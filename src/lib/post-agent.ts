import Anthropic from "@anthropic-ai/sdk";
import { and, desc, eq, gte, isNotNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, BufferSettings } from "@/db/schema";
import { BufferError, bufferChannels, bufferKey, bufferMcpUrl, bufferSettings, serviceLabel } from "@/lib/buffer";
import { draftFillerPost, draftJobPost, jobMaterial, postIdeas } from "@/lib/social-posts";
import { CARD_LAYOUTS, cleanCard } from "@/lib/post-card";
import { publicSite } from "@/lib/site-defaults";
import { notify } from "@/lib/alerts";

/*
 * The weekly post planner: one Claude request loop with Buffer as its tools.
 *
 * Claude gets the business's facts, finished jobs with photos (not posted yet), shareable reviews and recent
 * posts, plus:
 *   - Buffer's MCP server (Claude API MCP connector, the business's own Buffer key): read-only tools to see
 *     channels, what was posted and how it did, and one write tool, create_idea, for video ideas;
 *   - web search, to see what formats are trending this week;
 *   - draft_job_post (ours): drafts a post from a finished job's photos in Nucleus, for the owner to approve.
 * Nothing is published by the planner: job posts wait for approval in Nucleus (then go to the Buffer queue),
 * and video ideas wait on Buffer's Ideas board for someone to film them.
 */

const MODEL = "claude-opus-5-5";
const MAX_TURNS = 10;

/** Buffer tools the planner may use. Everything else on the server (create_post, delete_post…) stays off. */
export const PLANNER_BUFFER_TOOLS = ["get_account", "list_channels", "get_channel", "list_posts", "get_aggregated_post_metrics", "list_ideas", "list_idea_groups", "list_tags", "create_idea", "search_instagram_audio"];

/** The planner always uses Claude (it needs the MCP connector), even when DeepSeek writes other replies. */
export const plannerAvailable = () => Boolean(process.env.ANTHROPIC_API_KEY);

let client: Anthropic | null = null;
const anthropic = () => (client ??= new Anthropic({ maxRetries: 2, timeout: 120_000 }));

export type PlanResult = { ok: boolean; drafts: number; ideas: number; summary: string; error?: string };

type JobIdea = { id: string; name: string; photos: number; finished: string | null; notes: string };

async function context(b: Business) {
  const site = publicSite(b);
  const jobs: JobIdea[] = [];
  for (const j of await postIdeas(b.id)) {
    const m = await jobMaterial(b.id, j.id);
    // Job names are often "Kitchen repaint – Smith": only the work, never the customer.
    jobs.push({ id: j.id, name: j.name.split(/\s+[–—-]\s+/)[0].trim(), photos: Number(j.photos), finished: j.endDate ? String(j.endDate) : null, notes: (m?.notes ?? "").slice(0, 600) });
  }
  const reviews = await db
    .select({ rating: schema.reviewRequests.rating, comment: schema.reviewRequests.comment })
    .from(schema.reviewRequests)
    .where(and(eq(schema.reviewRequests.businessId, b.id), eq(schema.reviewRequests.shareOk, true), gte(schema.reviewRequests.rating, 4), isNotNull(schema.reviewRequests.comment)))
    .orderBy(desc(schema.reviewRequests.ratedAt))
    .limit(5);
  const recent = await db
    .select({ caption: schema.socialPosts.caption, status: schema.socialPosts.status, at: schema.socialPosts.createdAt })
    .from(schema.socialPosts)
    .where(and(eq(schema.socialPosts.businessId, b.id), sql`${schema.socialPosts.createdAt} > now() - interval '60 days'`))
    .orderBy(desc(schema.socialPosts.createdAt))
    .limit(10);
  return { site, jobs, reviews, recent };
}

export function plannerSystem(b: Business, s: BufferSettings, perWeek: number) {
  const channels = bufferChannels(b).map((c) => `${serviceLabel(c.service)} (${c.name})`).join(", ") || "none chosen";
  return [
    `You plan one week of social media posts for ${b.name.replace(/\.+$/, "")}, a local ${b.trade.toLowerCase()} company. The owner is busy on job sites; your output is drafts and ideas they can approve in a minute.`,
    `Buffer organization: ${s.organizationName ?? "the connected one"} (organizationId ${s.organizationId}). Channels posts go to: ${channels}. Use only this organization.`,
    `Plan ${perWeek} posts in total for the coming week:`,
    "1. Job posts first. For each finished job listed in the facts that would make a good post, call draft_job_post with its job id and a caption. Use only jobs from the list. Real before/after work is the best content a trade business has.",
    ...(s.filler !== false
      ? [
          "2. Not enough job posts to fill the week? Fill the remaining slots with draft_filler_post, so the page never goes quiet. Useful, evergreen posts a homeowner would save or share: a practical tip, a seasonal checklist for this time of year where they live, a common question answered, myth vs fact, how to choose or prepare for this kind of work, a service the business offers, or a shared review (only from the reviews listed, quoted word for word, first name only). Vary the kinds across the week and don't repeat recent topics. Most should have a simple drawn image (card); a plain text post is fine now and then (it skips Instagram). Card text is short: a headline under 70 characters and up to 4 lines under 60 characters each, no emoji, no hashtags. Never state prices, guarantees, licences, awards, years in business or numbers you weren't given.",
          "3. Then save one or two short-video ideas the crew can film on a job site with a phone in under 15 minutes.",
        ]
      : ["2. Fill the remaining slots with short-video ideas the crew can film on a job site with a phone in under 15 minutes."]),
    "For video ideas: search the web once or twice for formats trending this week on TikTok and Instagram Reels for trades and home services, and adapt a format (a hook, a reveal, a satisfying process shot, a myth vs fact, a day-in-the-life), never copy someone's video. Save each with Buffer's create_idea: title = the hook; text = the shot list (numbered shots), on-screen text, the caption with hashtags, and a note on sound (pick from Instagram's library in Buffer; don't use copyrighted music outside it). Set services to the channels' platforms.",
    "Before planning, call list_posts for the last 30 days of sent posts (with metrics if allowed) and list_ideas, so you don't repeat a topic and you lean towards what did well. If a Buffer tool fails, carry on without it.",
    "Captions: 2 to 4 short sentences in a warm, confident, plain-spoken voice, a one-line call to action (message us or call for a free quote), then 3 to 6 hashtags on the last line. Never invent facts: no prices, customer names, street addresses, timelines, awards or claims not in the facts. Don't name customers. One or two emoji at most. If a video idea would use AI-made footage, say it must be labelled as AI-generated.",
    "Never schedule or publish anything: you can only draft posts (they wait for the owner's approval) and save ideas.",
    "When done, reply with a short summary for the owner (3 to 6 lines, plain text): what you drafted, what to film, and one tip from what performed well, if you saw any numbers.",
  ].join("\n");
}

export function plannerFacts(b: Business, c: Awaited<ReturnType<typeof context>>, now: Date) {
  const city = c.site.content.primaryCity || "";
  return [
    `Today: ${now.toISOString().slice(0, 10)}.`,
    `Business: ${b.name.replace(/\.+$/, "")}, ${b.trade.toLowerCase()}${city ? `, ${city}` : ""}.${b.phone ? ` Phone: ${b.phone}.` : ""}`,
    c.site.content.serviceAreas?.length ? `Service areas: ${c.site.content.serviceAreas.map((a) => a.name).join(", ")}.` : "",
    "",
    "Finished jobs with photos, not posted yet (draft_job_post takes the id):",
    ...(c.jobs.length ? c.jobs.map((j) => `- id ${j.id}: ${j.name}; ${j.photos} photos${j.finished ? `; finished ${j.finished}` : ""}${j.notes ? `; crew notes: ${j.notes}` : ""}`) : ["- none this week"]),
    "",
    "Reviews customers agreed to share (first names only if you quote one):",
    ...(c.reviews.length ? c.reviews.map((r) => `- ${r.rating}★ "${(r.comment ?? "").slice(0, 300)}"`) : ["- none"]),
    "",
    "Posts made in Nucleus in the last 60 days (don't repeat them):",
    ...(c.recent.length ? c.recent.map((p) => `- [${p.status}] ${p.caption.replace(/\s+/g, " ").slice(0, 160)}`) : ["- none"]),
  ].join("\n");
}

const DRAFT_TOOL: Anthropic.Beta.BetaTool = {
  name: "draft_job_post",
  description: "Draft a social post in Nucleus from a finished job: Nucleus picks the job's before/after photos and saves the post with your caption for the owner to approve. Use only job ids from the facts. Returns the draft's id, or why it couldn't be made.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      job_id: { type: "string", description: "A job id from the list of finished jobs." },
      caption: { type: "string", description: "The full caption: sentences, call to action, hashtags on the last line." },
    },
    required: ["job_id", "caption"],
    additionalProperties: false,
  },
};

const FILLER_TOOL: Anthropic.Beta.BetaTool = {
  name: "draft_filler_post",
  description: "Draft a post that needs no job photos (a tip, checklist, question answered, myth vs fact, service, or a shared review), optionally with a simple image Nucleus draws in the business's colour. Saved for the owner to approve. Returns the draft's id, or why it couldn't be made.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      caption: { type: "string", description: "The full caption: 2 to 4 short sentences, a one-line call to action, hashtags on the last line." },
      image: {
        anyOf: [
          { type: "null" },
          {
            type: "object",
            properties: {
              layout: { type: "string", enum: CARD_LAYOUTS, description: "tip, checklist (lines are the items), myth (line 1 the myth, line 2 the fact), quote (headline is the review's exact words, byline the first name), note (anything else)." },
              kicker: { type: "string", description: "2 to 4 words above the headline, e.g. \"Fall prep\". Empty for the default." },
              headline: { type: "string", description: "Under 70 characters." },
              lines: { type: "array", items: { type: "string" }, description: "Up to 4 lines, each under 60 characters." },
              byline: { type: "string", description: "For a quote: the customer's first name. Otherwise empty." },
            },
            required: ["layout", "kicker", "headline", "lines", "byline"],
            additionalProperties: false,
          },
        ],
        description: "The drawn image, or null for a text-only post.",
      },
    },
    required: ["caption", "image"],
    additionalProperties: false,
  },
};

/**
 * Plan this week's posts for one business with Claude and Buffer. Saves the summary in the Buffer settings
 * and sends the owner a marketing alert. Safe to call again: jobs already drafted aren't offered twice.
 */
export async function planWeek(b: Business, opts: { userId?: string | null; now?: Date } = {}): Promise<PlanResult> {
  const now = opts.now ?? new Date();
  const s = bufferSettings(b);
  const key = bufferKey(b);
  const fail = (error: string): PlanResult => ({ ok: false, drafts: 0, ideas: 0, summary: "", error });
  if (!plannerAvailable()) return fail("The post planner needs Claude: set ANTHROPIC_API_KEY.");
  if (!key || !s.organizationId) return fail("Connect Buffer first (Social → Connections).");
  const perWeek = Math.min(7, Math.max(1, s.perWeek ?? 3));
  const c = await context(b);
  const allowed = new Set(c.jobs.map((j) => j.id));
  let drafts = 0;
  let ideas = 0;

  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: plannerFacts(b, c, now) }];
  let summary = "";
  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const res = await anthropic().beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        betas: ["mcp-client-2025-11-20", "server-side-fallback-2026-07-01"],
        fallbacks: "default", // if a safety classifier declines, the API retries on a suitable fallback model
        output_config: { effort: "medium" },
        system: plannerSystem(b, s, perWeek),
        mcp_servers: [{ type: "url", name: "buffer", url: bufferMcpUrl(), authorization_token: key }],
        tools: [
          {
            type: "mcp_toolset",
            mcp_server_name: "buffer",
            default_config: { enabled: false },
            configs: Object.fromEntries(PLANNER_BUFFER_TOOLS.map((t) => [t, { enabled: true }])),
          },
          { type: "web_search_20260318", name: "web_search", max_uses: 3 },
          DRAFT_TOOL,
          ...(s.filler !== false ? [FILLER_TOOL] : []),
        ],
        messages,
      });
      // Keep every block (MCP tool listings, thinking) exactly as returned.
      messages.push({ role: "assistant", content: res.content });
      for (const block of res.content) {
        if (block.type === "mcp_tool_use" && block.name === "create_idea") ideas++;
        if (block.type === "mcp_tool_result" && block.is_error) {
          // A failed create_idea doesn't count.
          const use = res.content.find((x) => x.type === "mcp_tool_use" && x.id === block.tool_use_id);
          if (use && use.type === "mcp_tool_use" && use.name === "create_idea") ideas--;
        }
      }
      if (res.stop_reason === "refusal") return fail("Claude declined to plan posts this time. Try again later.");
      if (res.stop_reason === "pause_turn") continue; // long server-side work (search, MCP): let it carry on
      if (res.stop_reason === "tool_use") {
        const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
        for (const block of res.content) {
          if (block.type !== "tool_use") continue;
          const input = block.input as { job_id?: unknown; caption?: unknown };
          const jobId = typeof input?.job_id === "string" ? input.job_id : "";
          const caption = typeof input?.caption === "string" ? input.caption.replace(/\r\n/g, "\n").trim().slice(0, 2200) : "";
          let content: string;
          let isError = false;
          if (block.name === FILLER_TOOL.name) {
            const f = block.input as { caption?: unknown; image?: { layout?: string; kicker?: string; headline?: string; lines?: string[]; byline?: string } | null };
            const cap = typeof f?.caption === "string" ? f.caption.replace(/\r\n/g, "\n").trim().slice(0, 2200) : "";
            const card = f?.image ? cleanCard(f.image as never) : null;
            // A review card must quote a review the customer agreed to share, word for word.
            const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
            const realQuote = card?.layout !== "quote" || c.reviews.some((r) => norm(r.comment ?? "").includes(norm(card.headline)));
            if (!cap) { content = "Write a caption."; isError = true; }
            else if (f?.image && !card) { content = "The image needs a headline (or pass null for a text-only post)."; isError = true; }
            else if (!realQuote) { content = "A quote card must use the exact words of one of the shared reviews listed. Use another kind of post."; isError = true; }
            else if (drafts >= perWeek) { content = `That's the ${perWeek} posts for this week; don't draft more.`; isError = true; }
            else {
              const p = await draftFillerPost(b, { caption: cap, card, userId: opts.userId ?? null });
              drafts++;
              content = `Drafted (post ${p.id}${card ? ", with a drawn image" : ", text only"}). The owner approves it in Nucleus.`;
            }
            results.push({ type: "tool_result", tool_use_id: block.id, content, ...(isError ? { is_error: true } : {}) });
            continue;
          }
          if (block.name !== DRAFT_TOOL.name) {
            content = "Unknown tool.";
            isError = true;
          } else if (!allowed.has(jobId)) {
            content = "That job isn't in the list of finished jobs with photos (or already has a post). Use another one.";
            isError = true;
          } else if (!caption) {
            content = "Write a caption.";
            isError = true;
          } else if (drafts >= perWeek) {
            content = `That's the ${perWeek} posts for this week; don't draft more.`;
            isError = true;
          } else {
            const p = await draftJobPost(b, jobId, { userId: opts.userId ?? null, origin: "planner", caption });
            allowed.delete(jobId);
            if (p) {
              drafts++;
              content = `Drafted (post ${p.id}). The owner approves it in Nucleus.`;
            } else {
              content = "Couldn't find that job.";
              isError = true;
            }
          }
          results.push({ type: "tool_result", tool_use_id: block.id, content, ...(isError ? { is_error: true } : {}) });
        }
        messages.push({ role: "user", content: results });
        continue;
      }
      summary = res.content.map((x) => (x.type === "text" ? x.text : "")).join("").trim();
      break;
    }
  } catch (e) {
    const why = e instanceof BufferError || e instanceof Error ? e.message : "The planner stopped.";
    console.error("post planner failed", e);
    // Keep what was already drafted.
    await saveRun(b, now, `Stopped early: ${why}`);
    return { ok: false, drafts, ideas: Math.max(0, ideas), summary: "", error: why };
  }
  ideas = Math.max(0, ideas);
  summary ||= `${drafts} post${drafts === 1 ? "" : "s"} drafted, ${ideas} video idea${ideas === 1 ? "" : "s"} saved in Buffer.`;
  await saveRun(b, now, summary);
  if (drafts || ideas) {
    await notify(b, "marketing", {
      title: `This week's posts: ${drafts} to approve${ideas ? `, ${ideas} video idea${ideas === 1 ? "" : "s"} in Buffer` : ""}`,
      detail: summary.slice(0, 600),
      path: `/b/${b.slug}/social/posts`,
    });
  }
  return { ok: true, drafts, ideas, summary };
}

async function saveRun(b: Business, now: Date, summary: string) {
  const next: BufferSettings = { ...bufferSettings(b), lastRunAt: now.toISOString(), lastSummary: summary.slice(0, 2000) };
  await db.update(schema.businesses).set({ bufferSettings: next }).where(eq(schema.businesses.id, b.id));
  b.bufferSettings = next;
}

/** Daily cron: plan a week for each business with the weekly planner on and a week since its last plan. */
export async function planWeeksDue(now = new Date()) {
  if (!plannerAvailable()) return { skipped: "no Claude key" };
  const rows = await db
    .select()
    .from(schema.businesses)
    .where(and(eq(schema.businesses.archived, false), sql`(${schema.businesses.bufferSettings}->>'weekly')::boolean is true`));
  const due = rows.filter((b) => {
    const last = bufferSettings(b).lastRunAt;
    return bufferKey(b) && (!last || now.getTime() - new Date(last).getTime() > 6.5 * 864e5);
  });
  const out: Record<string, { drafts: number; ideas: number; error?: string }> = {};
  for (const b of due.slice(0, 20)) {
    const r = await planWeek(b, { now });
    out[b.slug] = { drafts: r.drafts, ideas: r.ideas, ...(r.error ? { error: r.error } : {}) };
  }
  return { due: due.length, ran: out };
}
