import { and, desc, eq, gte, isNotNull } from "drizzle-orm";
import { db, schema } from "@/db";
import type { PostMetrics, SocialNetwork, SocialPost } from "@/db/schema";
import { getJson } from "./social-sync/store";
import { apiBase } from "./test-hooks";

/*
 * Post performance: how each post published from Nucleus did on Facebook and Instagram (views, reach,
 * likes, comments, shares, saves), read back in the daily sync for posts up to 45 days old. From those,
 * "what works": which kinds of post, days and times get the most views for this business, shown on
 * Social → Stats and fed into the weekly review and the autopilot's posting times.
 */
const graph = () => `${apiBase("META_API_BASE", "https://graph.facebook.com")}/${process.env.META_GRAPH_VERSION ?? "v23.0"}`;
const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

type Insights = { data?: { name: string; values?: { value?: number }[] }[] };
const metric = (ins: Insights, ...names: string[]) => {
  for (const name of names) {
    const v = n(ins.data?.find((d) => d.name === name)?.values?.[0]?.value);
    if (v !== null) return v;
  }
  return null;
};

async function facebookPost(id: string, token: string): Promise<PostMetrics> {
  const p = await getJson<{ reactions?: { summary?: { total_count?: number } }; comments?: { summary?: { total_count?: number } }; shares?: { count?: number } }>(
    `${graph()}/${id}?fields=reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares&access_token=${token}`,
  );
  // Meta renames post insights now and then: try the current names, then the older ones.
  const ins = await getJson<Insights>(`${graph()}/${id}/insights?metric=post_media_view,post_impressions_unique,post_clicks&access_token=${token}`).catch(() => ({}) as Insights);
  return {
    views: metric(ins, "post_media_view", "post_impressions"), reach: metric(ins, "post_impressions_unique"), clicks: metric(ins, "post_clicks"),
    likes: n(p.reactions?.summary?.total_count), comments: n(p.comments?.summary?.total_count), shares: n(p.shares?.count) ?? 0, at: new Date().toISOString(),
  };
}

async function instagramPost(id: string, token: string): Promise<PostMetrics> {
  const m = await getJson<{ like_count?: number; comments_count?: number }>(`${graph()}/${id}?fields=like_count,comments_count&access_token=${token}`);
  const ins = await getJson<Insights>(`${graph()}/${id}/insights?metric=views,reach,shares,saved&access_token=${token}`).catch(() => ({}) as Insights);
  return { views: metric(ins, "views", "impressions"), reach: metric(ins, "reach"), shares: metric(ins, "shares"), saves: metric(ins, "saved"), likes: n(m.like_count), comments: n(m.comments_count), at: new Date().toISOString() };
}

/** Read back the numbers for this business's recent published posts on one network. */
export async function syncPostMetrics(businessId: string, network: "facebook" | "instagram", token: string) {
  const since = new Date(Date.now() - 45 * 864e5);
  const posts = await db.select().from(schema.socialPosts)
    .where(and(eq(schema.socialPosts.businessId, businessId), isNotNull(schema.socialPosts.publishedAt), gte(schema.socialPosts.publishedAt, since)))
    .orderBy(desc(schema.socialPosts.publishedAt)).limit(30);
  let updated = 0;
  for (const p of posts) {
    const id = p.results?.[network]?.id;
    if (!id) continue;
    try {
      const m = network === "facebook" ? await facebookPost(id, token) : await instagramPost(id, token);
      await db.update(schema.socialPosts).set({ metrics: { ...p.metrics, [network]: m } }).where(eq(schema.socialPosts.id, p.id));
      updated++;
    } catch {
      // A deleted post or a missing permission: keep the last numbers.
    }
  }
  return updated;
}

/* ---------- what works ---------- */

export const postViews = (p: Pick<SocialPost, "metrics">, net?: SocialNetwork) =>
  (net ? [net] : (["facebook", "instagram"] as SocialNetwork[])).reduce((s, k) => s + (p.metrics?.[k]?.views ?? p.metrics?.[k]?.reach ?? 0), 0);
export const postEngagement = (p: Pick<SocialPost, "metrics">) =>
  (["facebook", "instagram"] as SocialNetwork[]).reduce((s, k) => { const m = p.metrics?.[k]; return s + (m?.likes ?? 0) + (m?.comments ?? 0) * 2 + (m?.shares ?? 0) * 3 + (m?.saves ?? 0) * 3; }, 0);

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const slot = (h: number) => (h < 11 ? "morning (before 11)" : h < 14 ? "midday (11–2)" : h < 17 ? "afternoon (2–5)" : "evening (after 5)");

export type Insight = { label: string; text: string; better: string; worse?: string; lift: number | null; sample: number };
export type WhatWorks = { posts: number; withNumbers: number; avgViews: number; best: { id: string; caption: string; views: number; engagement: number; url?: string }[]; insights: Insight[] };

/** Compare groups of posts (average views) and say what gets more. Needs a few posts on each side. */
function compare(rows: { views: number }[][], names: string[], label: string): Insight | null {
  const avgs = rows.map((r) => (r.length ? r.reduce((s, x) => s + x.views, 0) / r.length : null));
  const ok = avgs.map((a, i) => (a !== null && rows[i].length >= 2 ? i : -1)).filter((i) => i >= 0);
  if (ok.length < 2) return null;
  ok.sort((a, b) => avgs[b]! - avgs[a]!);
  const top = ok[0], low = ok[ok.length - 1];
  const lift = avgs[low]! > 0 ? Math.round(((avgs[top]! - avgs[low]!) / avgs[low]!) * 100) : null;
  if (lift !== null && lift < 15) return null; // too close to call
  return { label, better: names[top], worse: names[low], lift, sample: rows[top].length + rows[low].length, text: `${names[top]} get ${lift !== null ? `${lift}% more` : "more"} views than ${names[low]}` };
}

export async function whatWorks(businessId: string, tz = "America/Toronto"): Promise<WhatWorks> {
  const since = new Date(Date.now() - 120 * 864e5);
  const posts = await db.select().from(schema.socialPosts)
    .where(and(eq(schema.socialPosts.businessId, businessId), isNotNull(schema.socialPosts.publishedAt), gte(schema.socialPosts.publishedAt, since)))
    .orderBy(desc(schema.socialPosts.publishedAt)).limit(200);
  const rows = posts.map((p) => {
    const local = new Date(p.publishedAt!.toLocaleString("en-US", { timeZone: tz }));
    return { p, views: postViews(p), eng: postEngagement(p), photos: p.photos.length, day: local.getDay(), hour: local.getHours(), long: p.caption.length > 300, beforeAfter: /before|after/i.test(p.caption) || p.photos.length > 1, has: Object.keys(p.metrics ?? {}).length > 0 };
  });
  const measured = rows.filter((r) => r.has);
  const insights: Insight[] = [];
  const add = (i: Insight | null) => { if (i) insights.push(i); };
  add(compare([measured.filter((r) => r.beforeAfter), measured.filter((r) => !r.beforeAfter)], ["Before/after posts", "single-photo posts"], "Kind of post"));
  add(compare([measured.filter((r) => r.photos >= 3), measured.filter((r) => r.photos <= 2)], ["Posts with 3+ photos", "posts with 1–2 photos"], "Number of photos"));
  add(compare([measured.filter((r) => !r.long), measured.filter((r) => r.long)], ["Short captions", "long captions"], "Caption length"));
  add(compare([measured.filter((r) => r.p.origin === "review"), measured.filter((r) => r.p.origin !== "review")], ["Customer review posts", "other posts"], "Reviews"));
  const byDay = DAYS.map((_, d) => measured.filter((r) => r.day === d));
  add(compare(byDay, DAYS.map((d) => `${d} posts`), "Best day"));
  const slots = ["morning (before 11)", "midday (11–2)", "afternoon (2–5)", "evening (after 5)"];
  add(compare(slots.map((s) => measured.filter((r) => slot(r.hour) === s)), slots.map((s) => `Posts in the ${s}`), "Best time"));
  const avgViews = measured.length ? Math.round(measured.reduce((s, r) => s + r.views, 0) / measured.length) : 0;
  const best = [...measured].sort((a, b) => b.views - a.views || b.eng - a.eng).slice(0, 3)
    .map((r) => ({ id: r.p.id, caption: r.p.caption.slice(0, 140), views: r.views, engagement: r.eng, url: r.p.results?.instagram?.url ?? r.p.results?.facebook?.url }));
  return { posts: rows.length, withNumbers: measured.length, avgViews, best, insights };
}

/** One line per finding, for the weekly review's facts. */
export const whatWorksFacts = (w: WhatWorks) =>
  w.withNumbers
    ? `Post performance (last 120 days, ${w.withNumbers} posts with numbers, ${w.avgViews} views on average): ${w.insights.map((i) => i.text).join("; ") || "no clear pattern yet"}. Top post: "${w.best[0]?.caption.slice(0, 80) ?? ""}" (${w.best[0]?.views ?? 0} views).`
    : "Post performance: no per-post numbers yet (connect Facebook/Instagram and publish from Nucleus).";
