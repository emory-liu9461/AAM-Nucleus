import Anthropic from "@anthropic-ai/sdk";
import { and, desc, eq, inArray, lte, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, PostCard, SocialNetwork, SocialPhoto, SocialPost, SocialResult } from "@/db/schema";
import { MetaError, metaConnected, metaSettings, publishFacebook, publishInstagram } from "@/lib/meta";
import { publicSite } from "@/lib/site-defaults";
import { aiProvider } from "@/lib/ai-provider";
import { deepseekTurn } from "@/lib/deepseek";
import { bufferReady, sendToBuffer } from "@/lib/buffer";
import { googleAccess } from "@/lib/social-sync";
import { googleLocalPost } from "@/lib/social-sync/google";

/*
 * Social posts: drafted in Nucleus (photos from jobs or the website gallery, caption written by AI and
 * edited by the team), approved, then published to Facebook and Instagram, or copied to Google Business.
 */

const { socialPosts, jobPhotos, projectPhotos, jobs, businesses } = schema;

import { renderCard } from "./post-card";

export const NETWORKS: { key: SocialNetwork; label: string; auto: boolean }[] = [
  { key: "facebook", label: "Facebook", auto: true },
  { key: "instagram", label: "Instagram", auto: true },
  { key: "google", label: "Google Business Profile", auto: false },
  { key: "buffer", label: "Buffer queue", auto: true },
];
export const networkLabel = (n: string) => NETWORKS.find((x) => x.key === n)?.label ?? n;

/** Public address Facebook/Instagram download photo n of the post from (secret token in the link). */
export const postPhotoUrl = (base: string, post: Pick<SocialPost, "token">, n: number) => `${base.replace(/\/$/, "")}/api/public/social/${post.token}/${n}`;

/** Thumbnail address for a photo inside Nucleus (job photos via their project page, website photos are public). */
export function thumbUrl(p: SocialPhoto, portal?: string | null, postToken?: string) {
  if (p.source === "card") return `/api/public/card/${postToken}/${p.id}`;
  return p.source === "site" ? `/api/public/photos/${p.id}` : portal ? `/p/${portal}/photo/${p.id}` : `/api/public/photos/${p.id}`;
}

export async function loadPhoto(businessId: string, p: SocialPhoto) {
  if (p.source === "card") {
    const [b] = await db.select({ name: schema.businesses.name, color: schema.businesses.color, phone: schema.businesses.phone }).from(schema.businesses).where(eq(schema.businesses.id, businessId));
    return b ? { data: await renderCard(b, p.card), mime: "image/png" } : null;
  }
  const t = p.source === "job" ? jobPhotos : projectPhotos;
  const [row] = await db.select({ data: t.data, mime: t.mime }).from(t).where(and(eq(t.id, p.id), eq(t.businessId, businessId)));
  return row ?? null;
}

/** Which networks this business can publish to automatically. */
export function connectedNetworks(b: Business) {
  const s = metaSettings(b);
  return { facebook: metaConnected(b), instagram: metaConnected(b) && Boolean(s.igUserId), google: false, buffer: bufferReady(b) };
}

/* ---------------- AI caption ---------------- */

let client: Anthropic | null = null;
const anthropic = () => (client ??= new Anthropic({ maxRetries: 2, timeout: 45_000 }));

export type CaptionInput = { service?: string | null; city?: string | null; jobName?: string | null; notes?: string | null; photoCount: number; instruction?: string | null; current?: string | null };

/** A short, friendly caption for a finished-job post. Falls back to a template without an API key. */
export async function draftCaption(b: Business, input: CaptionInput): Promise<string> {
  const site = publicSite(b);
  const name = b.name.replace(/\.+$/, "");
  const city = input.city || site.content.primaryCity || "";
  // Job names are often "Kitchen repaint – Smith": keep only the work, never the customer's name.
  const work = (input.service || input.jobName || "").split(/\s+[–—-]\s+/)[0].trim();
  const fallback = () => {
    const what = work || `${b.trade.toLowerCase()} project`;
    return `Another ${what.toLowerCase()} wrapped up${city ? ` in ${city}` : ""}! ${input.photoCount > 1 ? "Swipe to see the before and after." : ""}\n\nQuality work, clear communication and a clean job site, every time. Thinking about your own project? Message us or call ${b.phone ?? "us"} for a free quote.\n\n#${b.trade.replace(/\W+/g, "")} ${city ? `#${city.split(",")[0].replace(/\W+/g, "")}` : ""} #BeforeAndAfter`.replace(/ +\n/g, "\n").trim();
  };
  const provider = aiProvider();
  if (!provider) return fallback();
  const facts = [
    `Business: ${name}, a ${b.trade.toLowerCase()} company${city ? ` in ${city}` : ""}.`,
    b.phone ? `Phone: ${b.phone}.` : "",
    input.service ? `Service: ${input.service}.` : "",
    work ? `Work done: ${work}.` : "",
    input.notes ? `Crew notes about the job: ${input.notes.slice(0, 1200)}` : "",
    `Photos attached to the post: ${input.photoCount}${input.photoCount > 1 ? " (a before/after or progress set)" : ""}.`,
  ].filter(Boolean).join("\n");
  const captionSystem =
        "You write social media captions for a local home-services company's Facebook, Instagram and Google Business Profile posts. " +
        "Write one caption: 2 to 4 short sentences in a warm, confident, plain-spoken voice, then a one-line call to action (message us or call for a free quote), then 3 to 6 relevant hashtags on the last line (trade, city, before/after). " +
        "Never invent facts: no prices, customer names, street addresses, timelines or claims that aren't in the facts. Don't name the customer. One or two emoji at most. Reply with the caption text only.";
  const captionUser = `${facts}${input.current ? `\n\nCurrent caption:\n${input.current}` : ""}${input.instruction ? `\n\nChange request: ${input.instruction}` : ""}`;
  if (provider === "deepseek") {
    try {
      const r = await deepseekTurn({ system: captionSystem, messages: [{ role: "user", content: captionUser }], maxTokens: 600, temperature: 0.8 });
      return r.text || fallback();
    } catch (e) {
      console.error("caption draft failed", e);
      return fallback();
    }
  }
  try {
    const response = await anthropic().beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 2000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default", // if a safety classifier declines, the API retries on a suitable fallback model
      output_config: { effort: "low" }, // a short caption doesn't need deep reasoning
      system: captionSystem,
      messages: [
        {
          role: "user",
          content: captionUser,
        },
      ],
    });
    if (response.stop_reason === "refusal") return fallback();
    const text = response.content.map((c) => (c.type === "text" ? c.text : "")).join("").trim();
    return text || fallback();
  } catch (e) {
    console.error("caption draft failed", e);
    return fallback();
  }
}

/* ---------------- publishing ---------------- */

/**
 * Publish (or hand to Facebook's scheduler) every automatic network that hasn't succeeded yet.
 * Instagram can't be scheduled through its API, so a scheduled post's Instagram part goes out when
 * it's due (the cron job, or anyone pressing Publish now).
 */
export async function publishPost(post: SocialPost, b: Business, base: string, opts: { now?: boolean } = {}) {
  const results: Partial<Record<SocialNetwork, SocialResult>> = { ...post.results };
  const urls = post.photos.map((_, i) => postPhotoUrl(base, post, i));
  const due = opts.now || !post.scheduledAt || post.scheduledAt.getTime() <= Date.now() + 60_000;
  const at = new Date().toISOString();
  const caption = post.caption.trim();
  await db.update(socialPosts).set({ status: "publishing", updatedAt: new Date() }).where(eq(socialPosts.id, post.id));
  // Google Business Profile posts automatically once Google is connected (Social → Connections); otherwise it's copy-and-paste.
  const google = post.networks.includes("google") ? await googleAccess(b.id).catch(() => null) : null;
  for (const net of post.networks) {
    if ((net === "google" && !google) || results[net]?.id) continue;
    try {
      if (net === "google") {
        if (!due) continue; // Google has no scheduler: goes out when it's due
        const site = publicSite(b);
        const link = site.business.domain ? `https://${site.business.domain}` : null;
        const r = await googleLocalPost(google!.token, google!.location, caption.replace(/(^|\s)#\w+/g, "").trim(), urls[0], link);
        results.google = { id: r.name, url: r.searchUrl, at };
        continue;
      }
      if (net === "facebook") {
        const r = await publishFacebook(b, caption, urls, due ? null : post.scheduledAt);
        results.facebook = { id: r.id, url: r.url, at, scheduled: r.scheduled };
      } else if (net === "instagram") {
        if (!due) continue; // goes out when it's due
        const r = await publishInstagram(b, caption, urls);
        results.instagram = { id: r.id, url: r.url, at };
      } else if (net === "buffer") {
        // Buffer keeps its own queue and schedule: hand it over once, with the chosen time if there is one.
        results.buffer = await sendToBuffer(b, { ...post, caption }, urls);
      }
    } catch (e) {
      results[net] = { error: e instanceof MetaError || e instanceof Error ? e.message : "Couldn't publish.", at };
    }
  }
  const auto = post.networks.filter((n) => n !== "google" || google);
  const failed = auto.some((n) => results[n]?.error);
  // Still to go out: Instagram waiting for its time, or Facebook holding it for the scheduled time.
  const waiting = auto.some((n) => (!results[n]?.id && !results[n]?.error) || results[n]?.scheduled);
  const status = failed ? "failed" : waiting ? "scheduled" : "published";
  const [saved] = await db
    .update(socialPosts)
    .set({ results, status, publishedAt: status === "published" ? new Date() : post.publishedAt, updatedAt: new Date() })
    .where(eq(socialPosts.id, post.id))
    .returning();
  return saved;
}

/** Scheduled posts that are due: publish what's left (Instagram), and mark Facebook-scheduled ones as published. */
export async function publishDuePosts(base: string) {
  const due = await db
    .select({ p: socialPosts, b: businesses })
    .from(socialPosts)
    .innerJoin(businesses, eq(businesses.id, socialPosts.businessId))
    .where(and(eq(socialPosts.status, "scheduled"), lte(socialPosts.scheduledAt, new Date()), eq(businesses.archived, false)))
    .limit(50);
  let published = 0;
  for (const { p, b } of due) {
    // Facebook published it itself at the scheduled time.
    const results = { ...p.results };
    if (results.facebook?.scheduled) results.facebook = { ...results.facebook, scheduled: false };
    const r = await publishPost({ ...p, results }, b, base, { now: true });
    if (r.status === "published") published++;
  }
  return { due: due.length, published };
}

/** Finished jobs with photos that don't have a post yet: ideas for the next post. */
export async function postIdeas(businessId: string) {
  return db
    .select({
      id: jobs.id,
      name: jobs.name,
      endDate: jobs.endDate,
      photos: sql<number>`(select count(*) from job_photos jp where jp.job_id = ${jobs.id})`,
    })
    .from(jobs)
    .where(and(
      eq(jobs.businessId, businessId),
      inArray(jobs.status, ["completed", "closed"]),
      sql`exists (select 1 from job_photos jp where jp.job_id = ${jobs.id})`,
      sql`not exists (select 1 from social_posts sp where sp.job_id = ${jobs.id})`,
      sql`coalesce(${jobs.endDate}, ${jobs.createdAt}::date) > now() - interval '90 days'`,
    ))
    .orderBy(desc(jobs.endDate))
    .limit(6);
}

export async function postsFor(businessId: string) {
  return db.select().from(socialPosts).where(eq(socialPosts.businessId, businessId)).orderBy(desc(socialPosts.updatedAt)).limit(200);
}

/**
 * A draft post from a finished job: up to 4 of its photos (the first, before, and the latest, after,
 * and a couple in between) and an AI caption that never names the customer. Not published until approved.
 */
export async function draftJobPost(b: Business, jobId: string, opts: { userId?: string | null; origin?: string | null; caption?: string } = {}) {
  const { randomBytes } = await import("node:crypto");
  const m = await jobMaterial(b.id, jobId);
  if (!m) return null;
  const ids = m.photos.length <= 4 ? m.photos : [m.photos[0], m.photos[Math.floor(m.photos.length / 3)], m.photos[Math.floor((2 * m.photos.length) / 3)], m.photos[m.photos.length - 1]];
  const photos: SocialPhoto[] = ids.map((id) => ({ source: "job" as const, id }));
  const caption = opts.caption ?? (await draftCaption(b, { jobName: m.job.name, notes: m.notes, city: null, photoCount: photos.length }));
  const nets = connectedNetworks(b);
  // With Buffer connected, posts go through its queue (which covers Facebook and Instagram there too).
  const networks: SocialNetwork[] = nets.buffer
    ? ["buffer"]
    : [...(nets.facebook ? ["facebook" as const] : []), ...(nets.instagram && photos.length ? ["instagram" as const] : []), "google"];
  const [p] = await db
    .insert(socialPosts)
    .values({ businessId: b.id, jobId: m.job.id, caption, photos, networks, token: randomBytes(16).toString("hex"), createdById: opts.userId ?? null, origin: opts.origin ?? null })
    .returning();
  return p;
}

/** The job's photos (oldest first, so "before" shots come first) and its crew notes, for a new post. */
export async function jobMaterial(businessId: string, jobId: string) {
  const [job] = await db.select().from(jobs).where(and(eq(jobs.id, jobId), eq(jobs.businessId, businessId)));
  if (!job) return null;
  const photos = await db.select({ id: jobPhotos.id }).from(jobPhotos).where(and(eq(jobPhotos.jobId, job.id), ne(jobPhotos.kind, "receipt"))).orderBy(jobPhotos.createdAt);
  const notes = await db.select({ note: schema.jobUpdates.note }).from(schema.jobUpdates)
    .where(and(eq(schema.jobUpdates.jobId, job.id), sql`${schema.jobUpdates.note} is not null`)).orderBy(schema.jobUpdates.createdAt).limit(10);
  return { job, photos: photos.map((p) => p.id), notes: notes.map((n) => n.note).filter(Boolean).join(" ") };
}


/**
 * A filler post for a week without enough job photos: a caption, and optionally a simple drawn card
 * (tip, checklist, myth vs fact, a shared review). Saved as a draft for the owner to approve.
 */
export async function draftFillerPost(b: Business, opts: { caption: string; card: PostCard | null; userId?: string | null }) {
  const { randomBytes } = await import("node:crypto");
  const photos: SocialPhoto[] = opts.card ? [{ source: "card", id: randomBytes(8).toString("hex"), card: opts.card }] : [];
  const nets = connectedNetworks(b);
  const networks: SocialNetwork[] = nets.buffer ? ["buffer"] : [...(nets.facebook ? ["facebook" as const] : []), ...(nets.instagram && photos.length ? ["instagram" as const] : []), "google"];
  const [p] = await db.insert(socialPosts).values({ businessId: b.id, caption: opts.caption, photos, networks, token: randomBytes(16).toString("hex"), createdById: opts.userId ?? null, origin: "filler" }).returning();
  return p;
}
