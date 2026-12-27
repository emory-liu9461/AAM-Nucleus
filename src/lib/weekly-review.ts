import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business } from "@/db/schema";
import { marketingEfficiency, marketingMetrics, type MarketingMetrics } from "@/lib/metrics";
import { latestSocial, socialSummary } from "@/lib/social-stats";
import { auditBusiness } from "@/lib/optimize";
import { aiWrite, parseJsonReply } from "@/lib/ai-write";
import { notify } from "@/lib/alerts";
import { publicSite } from "@/lib/site-defaults";
import { whatWorks, whatWorksFacts } from "@/lib/post-performance";
import { businessTz } from "@/lib/calendar";

/*
 * Weekly marketing review: every Monday, compare last week with the week before (website visits and
 * where they came from, leads, calls, social views and followers, posts, reviews, spend), then write
 * 3-5 concrete things to do this week to get more views and leads. Saved for the Stats tab and sent
 * to the alert list.
 */

export type ReviewAction = { title: string; why: string; how: string; channel: string };
export type WeeklyReview = {
  at: string;
  week: string; // "Dec 14 – Dec 20"
  headline: string;
  numbers: { label: string; now: number; before: number }[];
  wins: string[];
  actions: ReviewAction[];
  posts: { day: string; network: string; idea: string }[];
  ai: boolean;
};

const KEY = (id: string) => `weekly_review:${id}`;
const DAY = 864e5;

export async function weeklyReviews(businessId: string): Promise<WeeklyReview[]> {
  const [row] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, KEY(businessId)));
  try { return row?.value ? (JSON.parse(row.value) as WeeklyReview[]) : []; } catch { return []; }
}

async function postsBy(businessId: string, from: Date, to: Date) {
  const rows = await db.select({ networks: schema.socialPosts.networks }).from(schema.socialPosts)
    .where(and(eq(schema.socialPosts.businessId, businessId), gte(schema.socialPosts.publishedAt, from), lt(schema.socialPosts.publishedAt, to)));
  const out: Record<string, number> = {};
  for (const r of rows) for (const n of r.networks) out[n] = (out[n] ?? 0) + 1;
  return { total: rows.length, byNetwork: out };
}

async function topPages(businessId: string, from: Date, to: Date) {
  return db.select({ path: schema.siteVisits.path, n: sql<number>`count(*)::int` }).from(schema.siteVisits)
    .where(and(eq(schema.siteVisits.businessId, businessId), gte(schema.siteVisits.createdAt, from), lt(schema.siteVisits.createdAt, to)))
    .groupBy(schema.siteVisits.path).orderBy(desc(sql`count(*)`)).limit(6);
}

const leadsOf = (m: MarketingMetrics) => Object.values(m.leadChannels).reduce((s, v) => s + v, 0);
const fmtDay = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Build (and save) this week's review. */
export async function buildWeeklyReview(b: Business, now = new Date()): Promise<WeeklyReview> {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = new Date(end.getTime() - 7 * DAY);
  const prev = new Date(start.getTime() - 7 * DAY);
  const [m, pm, soc, psoc, posts, pposts, pages, channels, audit, eff] = await Promise.all([
    marketingMetrics(b.id, start, end), marketingMetrics(b.id, prev, start),
    socialSummary([b.id], start, end), socialSummary([b.id], prev, start),
    postsBy(b.id, start, end), postsBy(b.id, prev, start),
    topPages(b.id, start, end),
    latestSocial([b.id]),
    auditBusiness(b).catch(() => []),
    marketingEfficiency([b.id], new Date(end.getTime() - 30 * DAY), end),
  ]);
  const works = await whatWorks(b.id, businessTz(b)).catch(() => null);
  const numbers = [
    { label: "Website visits", now: m.visits, before: pm.visits },
    { label: "New leads", now: leadsOf(m), before: leadsOf(pm) },
    { label: "Phone calls", now: m.calls, before: pm.calls },
    { label: "Posts published", now: posts.total, before: pposts.total },
    { label: "New reviews", now: soc.newReviews, before: psoc.newReviews },
    { label: "New comments", now: soc.newComments, before: psoc.newComments },
  ];
  const fixes = audit.flatMap((a) => a.checks.filter((c) => c.ok === false).map((c) => `${a.title}: ${c.label}${c.detail ? ` (${c.detail})` : ""}`)).slice(0, 10);
  const site = publicSite(b);
  const facts = [
    `Business: ${b.name}, ${b.trade}, ${site.content.primaryCity || "city unknown"}. Services: ${site.content.services.map((s) => s.name).join(", ")}.`,
    `Week ${fmtDay(start)}–${fmtDay(new Date(end.getTime() - DAY))} vs the week before:`,
    ...numbers.map((n) => `- ${n.label}: ${n.now} (before: ${n.before})`),
    `Website visits by source this week: ${Object.entries(m.sources).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}. Before: ${Object.entries(pm.sources).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}.`,
    `Most-viewed pages: ${pages.map((p) => `${p.path} ${p.n}`).join(", ") || "none"}.`,
    `Leads by how they reached us: ${Object.entries(m.leadChannels).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}.`,
    `Posts by network this week: ${Object.entries(posts.byNetwork).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}.`,
    `Social channels (latest): ${channels.map((c) => `${c.channel}: ${c.followers ?? "?"} followers${c.followersBefore !== null && c.followers !== null ? ` (${c.followers - c.followersBefore >= 0 ? "+" : ""}${c.followers - c.followersBefore} in 30 days)` : ""}, ${c.views ?? "?"} views, ${c.likes ?? "?"} likes`).join("; ") || "none connected"}.`,
    `Reviews: ${soc.reviews ?? "?"} total, ${soc.rating?.toFixed(1) ?? "?"} stars, ${soc.unreplied} without a reply.`,
    eff.spend ? `Marketing spend (30 days): $${(eff.spend / 100).toFixed(0)}, ${eff.paidLeads} leads from paid sources, $${(eff.paidValue / 100).toFixed(0)} won. By source: ${eff.rows.filter((r) => r.spend).map((r) => `${r.source} $${(r.spend / 100).toFixed(0)} → ${r.leads} leads, ${r.won} won`).join("; ")}.` : "No marketing spend entered.",
    works ? whatWorksFacts(works) : "",
    `Setup problems found: ${fixes.join("; ") || "none"}.`,
  ].join("\n");

  const system =
    "You are a marketing coach for a small local home-services business. From last week's numbers, say what worked and give the 3-5 changes most likely to bring more views and leads THIS week. " +
    "Be specific and practical for a busy owner (what to post, where, when, leaning on the post-performance findings when there are any; which profile setting to fix; which ad source to cut or grow based on cost per lead). Prefer free actions; base every point on the numbers given and never invent numbers. " +
    'Reply with JSON only: {"headline": "one sentence on the week", "wins": ["up to 3 short things that went well"], ' +
    '"actions": [{"title": "short imperative", "why": "the number behind it", "how": "exact steps, 1-2 sentences", "channel": "Google|Facebook|Instagram|Website|Reviews|Ads|Phone"}], ' +
    '"posts": [{"day": "Mon|Tue|…", "network": "Instagram|Facebook|Google", "idea": "one-line post idea"}]} with exactly 3 posts.';
  const ai = parseJsonReply<Omit<WeeklyReview, "at" | "week" | "numbers" | "ai">>(await aiWrite(system, facts, { maxTokens: 1600 }));
  const week = `${fmtDay(start)} – ${fmtDay(new Date(end.getTime() - DAY))}`;
  const review: WeeklyReview = ai?.actions?.length
    ? { at: now.toISOString(), week, numbers, ai: true, headline: String(ai.headline ?? "").slice(0, 300), wins: (ai.wins ?? []).slice(0, 3), actions: ai.actions.slice(0, 5), posts: (ai.posts ?? []).slice(0, 3) }
    : { at: now.toISOString(), week, numbers, ai: false, ...ruleBased(numbers, posts.total, soc.unreplied, m, fixes, audit) };
  const list = [review, ...(await weeklyReviews(b.id))].slice(0, 8);
  const value = JSON.stringify(list);
  await db.insert(schema.appSettings).values({ key: KEY(b.id), value }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value } });
  return review;
}

/** Without an AI key: plain rules from the same numbers. */
function ruleBased(numbers: WeeklyReview["numbers"], posts: number, unreplied: number, m: MarketingMetrics, fixes: string[], audit: Awaited<ReturnType<typeof auditBusiness>>) {
  const visits = numbers[0];
  const actions: ReviewAction[] = [];
  if (posts < 3) actions.push({ title: "Post at least 3 times this week", why: `${posts} post${posts === 1 ? "" : "s"} went out last week`, how: "Use photos from finished jobs (Social → Posts). Tick Facebook, Instagram and Google on each.", channel: "Instagram" });
  if (unreplied) actions.push({ title: "Reply to every review", why: `${unreplied} review${unreplied === 1 ? "" : "s"} without a reply`, how: "Stats & optimize → Google Business Profile → Draft with AI, check it, post.", channel: "Reviews" });
  if (m.callsMissed) actions.push({ title: "Call back missed calls today", why: `${m.callsMissed} missed call${m.callsMissed === 1 ? "" : "s"} last week`, how: "Check Messages for the missed calls and voicemails; add a second phone to ring under Phone & email.", channel: "Phone" });
  if (visits.now < visits.before) actions.push({ title: "Win back website visits", why: `${visits.now} visits vs ${visits.before} the week before`, how: "Share your newest before/after post with a link to the site, and add a Google profile update.", channel: "Website" });
  for (const f of fixes.slice(0, Math.max(0, 5 - actions.length))) actions.push({ title: f.split(" (")[0], why: "Found by the optimizer", how: "See Stats & optimize for the fix.", channel: f.split(":")[0] });
  const score = audit.length ? Math.round(audit.reduce((s, a) => s + a.score, 0) / audit.length) : null;
  return {
    headline: `${visits.now} website visits and ${numbers[1].now} new leads last week${score !== null ? `; setup score ${score}/100` : ""}.`,
    wins: numbers.filter((n) => n.now > n.before && n.now > 0).map((n) => `${n.label} up: ${n.now} vs ${n.before}`).slice(0, 3),
    actions: actions.slice(0, 5),
    posts: [
      { day: "Tue", network: "Instagram", idea: "Before/after of a recent job" },
      { day: "Thu", network: "Facebook", idea: "A quick tip customers ask about" },
      { day: "Sat", network: "Google", idea: "Profile update with a job photo and a Learn more link" },
    ],
  };
}

/** Daily cron: on Mondays (UTC), each business with the weekly review on gets one, at most once in 6 days. */
export async function runWeeklyReviews(now = new Date()) {
  if (now.getUTCDay() !== 1) return { skipped: "not Monday" };
  const list = await db.select().from(schema.businesses).where(eq(schema.businesses.archived, false));
  const out: Record<string, unknown> = {};
  for (const b of list) {
    if (b.marketingSettings?.weeklyReview === false) continue;
    const last = (await weeklyReviews(b.id))[0];
    if (last && now.getTime() - new Date(last.at).getTime() < 6 * DAY) continue;
    try {
      const r = await buildWeeklyReview(b, now);
      await notify(b, "marketing", {
        title: `Weekly marketing review: ${r.actions.length} things to do this week`,
        detail: [r.headline, "", ...r.actions.map((a, i) => `${i + 1}. ${a.title}: ${a.how}`)].join("\n"),
        path: `/b/${b.slug}/social/stats#review`,
      });
      out[b.slug] = { actions: r.actions.length, ai: r.ai };
    } catch (e) {
      out[b.slug] = { error: e instanceof Error ? e.message : String(e) };
    }
  }
  return out;
}
