import { and, desc, eq, gte, inArray, isNull, lt, lte, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, Contact, MarketingSettings } from "@/db/schema";
import { alertSettings, notify } from "./alerts";
import { emailSettings, postmarkConfigured, postmarkSend, sendBusinessEmail } from "./email";
import { sendBusinessSms } from "./sms";
import { toE164 } from "./twilio";
import { draftJobPost } from "./social-posts";
import { referralLink, referralSettings, rewardFor, rewardText } from "./referrals";
import { marketingMetrics } from "./metrics";
import { moneyExact } from "./format";

/*
 * Marketing autopilot, run once a day (the daily cron). Six automations, each switched on or off per
 * business under Social → Marketing:
 *   1. a finished job with photos → a post drafted for approval (never published without a person);
 *   2. a 5-star review the customer agreed to share → on the website and drafted as a post;
 *      a 1–3 star review → an alert to call the customer;
 *   3. 30 days after a job → a text reminding the customer about the referral reward;
 *   4. a sent quote with no answer → a text on day 3, an email on day 10, a text on day 30
 *      (stops when they reply, accept or decline, or the quote expires);
 *   5. about 11 months after a job → a "planning anything else?" offer text;
 *   6. on the 1st of the month → last month's marketing summary emailed to the alert list.
 * Only things that happen after the autopilot is first turned on are acted on, so turning it on
 * never sends a burst of messages about old jobs and quotes. Offers go by text only (STOP opts out).
 */

const { jobs, contacts, quotes, reviewRequests, socialPosts, inboxMessages, leads, businesses } = schema;
const DAY = 864e5;
/** Most messages one automation sends for one business in a day. */
const DAILY_CAP = 25;
const POSTS_PER_DAY = 3;

export const AUTOMATIONS: { key: keyof Pick<MarketingSettings, "posts" | "reviews" | "referral" | "followUps" | "revive" | "winback" | "summary">; title: string; what: string; customer: boolean }[] = [
  { key: "posts", title: "Post drafts from finished jobs", what: "A job is completed with photos: a Facebook/Instagram post is drafted (photos and caption, no customer names) and you're alerted to approve it.", customer: false },
  { key: "reviews", title: "Reuse 5-star reviews", what: "A customer leaves 5 stars and agrees to share it: it's added to your website and drafted as a post. 1–3 stars: you're alerted to call them instead.", customer: false },
  { key: "referral", title: "Referral reminder after 30 days", what: "30 days after a job, a text reminding the customer about your referral reward, with their link. Needs referrals turned on.", customer: true },
  { key: "followUps", title: "Quote follow-ups", what: "A sent quote with no answer: a text on day 3, an email on day 10 and a text on day 30. Stops as soon as they reply, accept or decline.", customer: true },
  { key: "revive", title: "Check in on quiet requests", what: "A request with no quote and no word from the customer for 2 weeks: one text asking if they still need help. Stops for good after that one text.", customer: true },
  { key: "winback", title: "Win-back after 11 months", what: "About 11 months after a job, a text asking if they're planning anything else, with your request link.", customer: true },
  { key: "summary", title: "Monthly marketing summary", what: "On the 1st, last month's leads by source, quotes won and lost, reviews and posts, emailed to your alert list.", customer: false },
];

export const DEFAULT_REFERRAL_NUDGE =
  "Hi {name}, thanks again for choosing {business}! If a friend or neighbour needs work done, send them your link: {referral_link} You'll get {reward} your next job when they book. Reply STOP to opt out.";
export const DEFAULT_FOLLOW_UPS: [string, string, string] = [
  "Hi {name}, just checking you got your quote from {business} for {quote}: {link} Happy to answer questions or adjust anything.",
  "Hi {name},\n\nFollowing up on your quote for {quote}: {link}\n\nIf anything doesn't fit (the scope, the timing or the budget), reply to this email and we'll work it out with you.",
  "Hi {name}, still thinking about {quote}? Your quote is here: {link} If the timing isn't right, no problem, just let us know.",
];
export const DEFAULT_REVIVE =
  "Hi {name}, it's {business}. Are you still looking for help with {work}? Reply here and we'll find a time that suits you, or let us know if it's sorted. Reply STOP to opt out.";
export function defaultWinback(trade: string) {
  const offer = /paint/i.test(trade)
    ? "Another room, the trim or the exterior next?"
    : /clean/i.test(trade)
      ? "Time for another deep clean?"
      : "Anything else on the list this year?";
  return `Hi {name}, it's been about a year since {business} did your {job}. ${offer} Book a free quote: {link} Reply STOP to opt out.`;
}

export function marketingSettings(b: Pick<Business, "marketingSettings" | "trade">) {
  const m: MarketingSettings = b.marketingSettings ?? {};
  const f = m.followUpMessages ?? [];
  return {
    // Drafts and alerts need a person before anything goes out, so they're on by default.
    posts: m.posts ?? true,
    reviews: m.reviews ?? true,
    summary: m.summary ?? true,
    // Messages to customers are off until the owner turns them on.
    referral: m.referral ?? false,
    followUps: m.followUps ?? false,
    winback: m.winback ?? false,
    revive: m.revive ?? false,
    reviveMessage: m.reviveMessage?.trim() || DEFAULT_REVIVE,
    referralMessage: m.referralMessage?.trim() || DEFAULT_REFERRAL_NUDGE,
    winbackMessage: m.winbackMessage?.trim() || defaultWinback(b.trade),
    followUpMessages: DEFAULT_FOLLOW_UPS.map((d, i) => f[i]?.trim() || d) as [string, string, string],
    since: m.since ? new Date(m.since) : null,
    summaryMonth: m.summaryMonth ?? null,
  };
}

const fill = (t: string, v: Record<string, string>) => t.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? v[k] : m)).replace(/[ \t]+([.,!?])/g, "$1").trim();
/** "Kitchen repaint – Smith" → "kitchen repaint": the work, never the customer's name. */
const workOf = (name: string, trade: string) => (name.split(/\s+[–—-]\s+/)[0].trim() || `${trade} project`).toLowerCase();
const doneAt = sql<Date>`coalesce(${jobs.confirmedAt}, ${jobs.endDate}::timestamptz, ${jobs.createdAt})`;
/** When the job was finished: on or after / on or before a date. */
const doneFrom = (d: Date) => sql`${doneAt} >= ${d.toISOString()}::timestamptz`;
const doneBy = (d: Date) => sql`${doneAt} <= ${d.toISOString()}::timestamptz`;

/** Text first (offers go by text only, where STOP works); email only when `email` allows it. */
async function reach(b: Business, c: Contact, text: string, opts: { email?: string | null; emailFirst?: boolean; subject?: string; leadId?: string | null } = {}) {
  const phone = toE164(c.phone);
  const sms = async () => {
    if (!phone || c.smsOptOut) return false;
    const r = await sendBusinessSms(b, phone, text, { contactId: c.id, author: "system", leadId: opts.leadId ?? null });
    return !("error" in r && r.error);
  };
  const mail = async () => {
    if (!opts.email || !c.email) return false;
    const r = await sendBusinessEmail(b, c.email, opts.subject ?? b.name, opts.email, { contactId: c.id, author: "system", automated: true, leadId: opts.leadId ?? null });
    return !("error" in r && r.error);
  };
  if (opts.emailFirst) return (await mail()) || (await sms());
  return (await sms()) || (await mail());
}

/* ---------- 1. post drafts from finished jobs ---------- */

async function jobPosts(b: Business, since: Date) {
  const done = await db
    .select({ id: jobs.id, name: jobs.name })
    .from(jobs)
    .where(and(
      eq(jobs.businessId, b.id),
      inArray(jobs.status, ["completed", "closed"]),
      doneFrom(since),
      sql`exists (select 1 from job_photos jp where jp.job_id = ${jobs.id} and jp.kind <> 'receipt')`,
      sql`not exists (select 1 from social_posts sp where sp.job_id = ${jobs.id})`,
    ))
    .orderBy(desc(doneAt))
    .limit(POSTS_PER_DAY);
  for (const j of done) {
    const p = await draftJobPost(b, j.id, { origin: "job" });
    if (p) await notify(b, "marketing", { title: `Post ready to approve: ${workOf(j.name, b.trade)}`, detail: p.caption, path: `/b/${b.slug}/social/posts/${p.id}` });
  }
  return done.length;
}

/* ---------- 2. reviews ---------- */

async function reuseReviews(b: Business, since: Date) {
  const rows = await db
    .select({ r: reviewRequests, first: contacts.firstName, last: contacts.lastName, city: contacts.city })
    .from(reviewRequests)
    .innerJoin(contacts, eq(contacts.id, reviewRequests.contactId))
    .where(and(eq(reviewRequests.businessId, b.id), isNull(reviewRequests.reusedAt), gte(reviewRequests.ratedAt, since)))
    .limit(20);
  let reused = 0;
  let alerted = 0;
  for (const { r, first, last, city } of rows) {
    await db.update(reviewRequests).set({ reusedAt: new Date() }).where(eq(reviewRequests.id, r.id));
    const who = `${first} ${last}`.trim() || "A customer";
    if ((r.rating ?? 0) <= 3) {
      alerted++;
      await notify(b, "marketing", { title: `${r.rating}-star review from ${who}: worth a call`, detail: r.comment ?? "No comment left.", path: r.jobId ? `/b/${b.slug}/jobs/${r.jobId}` : `/b/${b.slug}/contacts/${r.contactId}` });
      continue;
    }
    if (r.rating !== 5 || !r.shareOk || !r.comment || r.comment.length < 15) continue;
    // First name and last initial only, as customers are told on the review page.
    const name = `${first}${last ? ` ${last[0]}.` : ""}`.trim();
    const [fresh] = await db.select({ site: businesses.site }).from(businesses).where(eq(businesses.id, b.id));
    const site = fresh?.site ?? {};
    const list = site.reviews ?? [];
    if (!list.some((x) => x.text === r.comment)) {
      await db.update(businesses).set({ site: { ...site, reviews: [{ name, city: city ?? undefined, text: r.comment, rating: 5 }, ...list].slice(0, 30) } }).where(eq(businesses.id, b.id));
    }
    const caption = `“${r.comment.trim()}”\n— ${name}${city ? `, ${city}` : ""} ⭐⭐⭐⭐⭐\n\nThank you for trusting ${b.name} with your project! Thinking about your own? Message us${b.phone ? ` or call ${b.phone}` : ""} for a free quote.\n\n#CustomerReview #${b.trade.replace(/\W+/g, "")}`;
    const p = r.jobId ? await draftJobPost(b, r.jobId, { origin: "review", caption }) : null;
    if (p) await notify(b, "marketing", { title: `5-star review added to your website; post ready to approve`, detail: r.comment, path: `/b/${b.slug}/social/posts/${p.id}` });
    reused++;
  }
  return { reused, alerted };
}

/* ---------- 3. referral reminder ---------- */

async function referralNudges(b: Business, since: Date, s: ReturnType<typeof marketingSettings>) {
  if (!referralSettings(b).enabled) return { sent: 0, skipped: "referrals are off" };
  const now = Date.now();
  const rows = await db
    .select({ job: jobs, c: contacts })
    .from(jobs)
    .innerJoin(contacts, eq(contacts.id, jobs.contactId))
    .where(and(
      eq(jobs.businessId, b.id),
      inArray(jobs.status, ["completed", "closed"]),
      isNull(jobs.referralNudgedAt),
      doneFrom(since),
      doneBy(new Date(now - 30 * DAY)),
      doneFrom(new Date(now - 60 * DAY)), // missed by more than a month: let it go
    ))
    .limit(DAILY_CAP);
  let sent = 0;
  for (const { job, c } of rows) {
    await db.update(jobs).set({ referralNudgedAt: new Date() }).where(eq(jobs.id, job.id));
    const link = await referralLink(b, c);
    if (!link) continue;
    const text = fill(s.referralMessage, { name: c.firstName, business: b.name, referral_link: link, reward: rewardText(rewardFor(b)), job: workOf(job.name, b.trade) });
    if (await reach(b, c, text)) sent++;
  }
  return { sent };
}

/* ---------- 4. quote follow-ups ---------- */

const FOLLOW_UP_DAYS = [3, 10, 30];

async function quoteFollowUps(b: Business, since: Date, s: ReturnType<typeof marketingSettings>, base: string) {
  const now = Date.now();
  const today = new Date().toISOString().slice(0, 10);
  const rows = await db
    .select({ q: quotes, c: contacts })
    .from(quotes)
    .innerJoin(contacts, eq(contacts.id, quotes.contactId))
    .where(and(eq(quotes.businessId, b.id), eq(quotes.status, "sent"), gte(quotes.sentAt, since), lt(quotes.followUps, 3), lte(quotes.sentAt, new Date(now - 3 * DAY))))
    .limit(100);
  let sent = 0;
  for (const { q, c } of rows) {
    if (sent >= DAILY_CAP) break;
    const n = q.followUps;
    if (q.sentAt!.getTime() + FOLLOW_UP_DAYS[n] * DAY > now) continue; // not due yet
    // They wrote back since the quote went out: a person is talking to them, so stop.
    const [answered] = await db.select({ id: inboxMessages.id }).from(inboxMessages).where(and(eq(inboxMessages.contactId, c.id), eq(inboxMessages.direction, "in"), gte(inboxMessages.createdAt, q.sentAt!))).limit(1);
    if (answered || (q.validUntil && q.validUntil < today)) {
      await db.update(quotes).set({ followUps: 3 }).where(eq(quotes.id, q.id));
      continue;
    }
    const text = fill(s.followUpMessages[n], { name: c.firstName, business: b.name, quote: q.title || "your project", link: `${base}/q/${q.token}`, total: moneyExact(q.total) });
    // Day 10 is the email (room to explain); days 3 and 30 are short texts. Each falls back to the other.
    const ok = await reach(b, c, text, { email: text, emailFirst: n === 1, subject: `Your quote from ${b.name}: ${q.title || q.number}`, leadId: q.leadId });
    await db.update(quotes).set({ followUps: n + 1, followUpAt: new Date() }).where(eq(quotes.id, q.id));
    if (ok) sent++;
  }
  return { sent };
}

/* ---------- check in on quiet requests ---------- */

async function reviveLeads(b: Business, since: Date, s: ReturnType<typeof marketingSettings>) {
  const now = Date.now();
  const rows = await db
    .select({ l: leads, c: contacts })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(and(
      eq(leads.businessId, b.id),
      inArray(leads.stage, ["new", "contacted"]),
      isNull(leads.revivedAt),
      gte(leads.createdAt, since),
      lte(leads.createdAt, new Date(now - 14 * DAY)),
      gte(leads.createdAt, new Date(now - 60 * DAY)),
      eq(contacts.smsOptOut, false),
    ))
    .limit(100);
  let sent = 0;
  for (const { l, c } of rows) {
    if (sent >= DAILY_CAP) break;
    // Anything in the last 10 days (either way), or a quote already out: someone is on it, leave it.
    const [recent] = await db.select({ id: inboxMessages.id }).from(inboxMessages).where(and(eq(inboxMessages.contactId, c.id), gte(inboxMessages.createdAt, new Date(now - 10 * DAY)))).limit(1);
    const [quoted] = await db.select({ id: quotes.id }).from(quotes).where(and(eq(quotes.leadId, l.id), ne(quotes.status, "draft"))).limit(1);
    if (recent) continue;
    await db.update(leads).set({ revivedAt: new Date() }).where(eq(leads.id, l.id));
    if (quoted) continue;
    const work = (l.title && !/quote request|website/i.test(l.title) ? l.title : `your ${b.trade.toLowerCase()} project`).toLowerCase();
    const text = fill(s.reviveMessage, { name: c.firstName, business: b.name, work });
    if (await reach(b, c, text, { leadId: l.id })) sent++;
  }
  return { sent };
}

/* ---------- 5. win-back ---------- */

async function winbacks(b: Business, s: ReturnType<typeof marketingSettings>, base: string) {
  const now = Date.now();
  const link = b.formEnabled && b.formKey ? `${base}/f/${b.formKey}` : b.domain ? `https://${b.domain}` : b.phone ?? "";
  if (!link) return { sent: 0, skipped: "no request link, website or phone number" };
  const rows = await db
    .select({ job: jobs, c: contacts })
    .from(jobs)
    .innerJoin(contacts, eq(contacts.id, jobs.contactId))
    .where(and(
      eq(jobs.businessId, b.id),
      inArray(jobs.status, ["completed", "closed"]),
      isNull(jobs.winbackSentAt),
      doneBy(new Date(now - 330 * DAY)),
      doneFrom(new Date(now - 345 * DAY)), // a two-week window, so turning it on doesn't message years of customers
      eq(contacts.smsOptOut, false),
    ))
    .limit(DAILY_CAP);
  let sent = 0;
  for (const { job, c } of rows) {
    await db.update(jobs).set({ winbackSentAt: new Date() }).where(eq(jobs.id, job.id));
    // Already back with something new (a request or job in the last 4 months): don't pitch them.
    const [busy] = await db.select({ id: leads.id }).from(leads).where(and(eq(leads.contactId, c.id), gte(leads.createdAt, new Date(now - 120 * DAY)))).limit(1);
    if (busy) continue;
    const text = fill(s.winbackMessage, { name: c.firstName, business: b.name, job: workOf(job.name, b.trade), link });
    if (await reach(b, c, text)) sent++;
  }
  return { sent };
}

/* ---------- 6. monthly summary ---------- */

const monthKey = (d: Date) => d.toISOString().slice(0, 7);

/** Last calendar month's marketing figures for one business. */
export async function monthSummary(b: Business, from: Date, to: Date) {
  const f = from.toISOString();
  const t = to.toISOString();
  const count = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
  const n = sql<number>`count(*)::int`;
  const sources = await db.select({ source: leads.source, n }).from(leads).where(and(eq(leads.businessId, b.id), gte(leads.createdAt, from), lt(leads.createdAt, to))).groupBy(leads.source);
  const social = await count(db.select({ n }).from(leads).where(and(eq(leads.businessId, b.id), gte(leads.createdAt, from), lt(leads.createdAt, to), sql`(${leads.source} in ('facebook','instagram') or ${leads.attribution}->>'utmSource' ~* '(facebook|instagram|fb|ig)' or ${leads.attribution}->>'fbclid' is not null)`)));
  const q = await db
    .select({
      sent: sql<number>`count(*) filter (where ${quotes.sentAt} >= ${f}::timestamptz and ${quotes.sentAt} < ${t}::timestamptz)::int`,
      won: sql<number>`count(*) filter (where ${quotes.acceptedAt} >= ${f}::timestamptz and ${quotes.acceptedAt} < ${t}::timestamptz)::int`,
      wonValue: sql<number>`coalesce(sum(${quotes.total}) filter (where ${quotes.acceptedAt} >= ${f}::timestamptz and ${quotes.acceptedAt} < ${t}::timestamptz), 0)::int`,
      lost: sql<number>`count(*) filter (where ${quotes.declinedAt} >= ${f}::timestamptz and ${quotes.declinedAt} < ${t}::timestamptz)::int`,
      followedUp: sql<number>`count(*) filter (where ${quotes.followUpAt} >= ${f}::timestamptz and ${quotes.followUpAt} < ${t}::timestamptz)::int`,
      wonAfterFollowUp: sql<number>`count(*) filter (where ${quotes.acceptedAt} >= ${f}::timestamptz and ${quotes.acceptedAt} < ${t}::timestamptz and ${quotes.followUps} > 0)::int`,
    })
    .from(quotes)
    .where(eq(quotes.businessId, b.id));
  const r = await db
    .select({
      asked: sql<number>`count(*) filter (where ${reviewRequests.sentAt} >= ${f}::timestamptz and ${reviewRequests.sentAt} < ${t}::timestamptz)::int`,
      clicked: sql<number>`count(*) filter (where ${reviewRequests.clickedAt} >= ${f}::timestamptz and ${reviewRequests.clickedAt} < ${t}::timestamptz)::int`,
      rated: sql<number>`count(*) filter (where ${reviewRequests.ratedAt} >= ${f}::timestamptz and ${reviewRequests.ratedAt} < ${t}::timestamptz)::int`,
      stars: sql<number | null>`avg(${reviewRequests.rating}) filter (where ${reviewRequests.ratedAt} >= ${f}::timestamptz and ${reviewRequests.ratedAt} < ${t}::timestamptz)::float`,
    })
    .from(reviewRequests)
    .where(eq(reviewRequests.businessId, b.id));
  const posts = await count(db.select({ n }).from(socialPosts).where(and(eq(socialPosts.businessId, b.id), gte(socialPosts.publishedAt, from), lt(socialPosts.publishedAt, to))));
  const waiting = await count(db.select({ n }).from(socialPosts).where(and(eq(socialPosts.businessId, b.id), eq(socialPosts.status, "draft"), ne(sql`coalesce(${socialPosts.origin}, '')`, ""))));
  const jobsIn = (col: typeof jobs.referralNudgedAt | typeof jobs.winbackSentAt) => count(db.select({ n }).from(jobs).where(and(eq(jobs.businessId, b.id), gte(col, from), lt(col, to))));
  const referrals = await count(db.select({ n }).from(schema.referralRewards).where(and(eq(schema.referralRewards.businessId, b.id), gte(schema.referralRewards.createdAt, from), lt(schema.referralRewards.createdAt, to))));
  const web = await marketingMetrics(b.id, from, to).catch(() => null);
  return {
    leads: sources.reduce((s, x) => s + x.n, 0),
    sources: Object.fromEntries(sources.map((x) => [x.source, x.n])),
    channels: web?.leadChannels ?? {},
    social,
    visits: web?.visits ?? 0,
    quotes: q[0],
    reviews: r[0],
    posts,
    waiting,
    referralNudges: await jobsIn(jobs.referralNudgedAt),
    winbacks: await jobsIn(jobs.winbackSentAt),
    referrals,
  };
}

export function summaryText(b: Business, label: string, m: Awaited<ReturnType<typeof monthSummary>>) {
  const nice = (o: Record<string, number>) => Object.entries(o).sort((a, z) => z[1] - a[1]).map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`).join(", ") || "none";
  const lines = [
    `${b.name}: marketing for ${label}`,
    "",
    `New requests: ${m.leads}${m.leads ? ` (by source: ${nice(m.sources)})` : ""}`,
    Object.keys(m.channels).length ? `How they reached you: ${nice(m.channels)}` : "",
    `From Facebook/Instagram: ${m.social}`,
    m.visits ? `Website visits: ${m.visits}` : "",
    "",
    `Quotes sent: ${m.quotes.sent} · won: ${m.quotes.won} (${moneyExact(m.quotes.wonValue)}) · declined: ${m.quotes.lost}`,
    m.quotes.followedUp ? `Quote follow-ups sent: ${m.quotes.followedUp}; quotes won after a follow-up: ${m.quotes.wonAfterFollowUp}` : "",
    "",
    `Review requests: ${m.reviews.asked} · went to a review site: ${m.reviews.clicked} · rated with us: ${m.reviews.rated}${m.reviews.stars ? ` (average ${m.reviews.stars.toFixed(1)} stars)` : ""}`,
    `Posts published: ${m.posts}${m.waiting ? ` · ${m.waiting} draft${m.waiting === 1 ? "" : "s"} waiting for your approval` : ""}`,
    m.referralNudges || m.referrals ? `Referral reminders sent: ${m.referralNudges} · referrals that became jobs: ${m.referrals}` : "",
    m.winbacks ? `Win-back texts sent: ${m.winbacks}` : "",
  ];
  return lines.filter((l, i, a) => l !== "" || (i > 0 && a[i - 1] !== "")).join("\n").trim();
}

async function monthlySummary(b: Business, s: ReturnType<typeof marketingSettings>, now: Date) {
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const key = monthKey(from);
  if (s.summaryMonth === key) return { sent: 0 };
  // Mark it first, so a failed send isn't retried every day for a month.
  await db.update(businesses).set({ marketingSettings: { ...(b.marketingSettings ?? {}), summaryMonth: key } }).where(eq(businesses.id, b.id));
  // Not for a month that ended before the autopilot was on.
  if (s.since && s.since >= to) return { sent: 0 };
  const e = emailSettings(b);
  const to_ = (await alertSettings(b)).emails;
  if (!e.fromAddress || !postmarkConfigured() || !to_.length) return { sent: 0, skipped: "email isn't set up" };
  const label = from.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const text = summaryText(b, label, await monthSummary(b, from, to)) + `\n\nYou get this because you're on the alert list for ${b.name} (Settings → Alerts). Turn it off under Social → Marketing.`;
  let sent = 0;
  for (const addr of to_) {
    const r = await postmarkSend({ from: `"Nucleus · ${b.name.replace(/"/g, "")}" <${e.fromAddress}>`, to: addr, subject: `Marketing summary for ${label} · ${b.name}`, text }).then(() => true, (err) => (console.error("summary failed", err), false));
    if (r) sent++;
  }
  return { sent };
}

/* ---------- the daily run ---------- */

/** Run every switched-on automation for one business. Never throws. */
export async function runMarketing(b: Business, base: string, now = new Date()) {
  const s = marketingSettings(b);
  const since = s.since;
  const out: Record<string, unknown> = {};
  const step = async (name: string, on: boolean, f: () => Promise<unknown>) => {
    if (!on) return;
    try { out[name] = await f(); } catch (e) { console.error("marketing", name, b.id, e); out[name] = { error: e instanceof Error ? e.message : String(e) }; }
  };
  if (since) {
    await step("posts", s.posts, () => jobPosts(b, since));
    await step("reviews", s.reviews, () => reuseReviews(b, since));
    await step("referral", s.referral, () => referralNudges(b, since, s));
    await step("followUps", s.followUps, () => quoteFollowUps(b, since, s, base));
    await step("revive", s.revive, () => reviveLeads(b, since, s));
  }
  await step("winback", s.winback, () => winbacks(b, s, base));
  await step("summary", s.summary && now.getUTCDate() <= 7, () => monthlySummary(b, s, now));
  return out;
}

/** Every active business, for the daily cron. A business is first stamped with `since` the first time it runs. */
export async function runMarketingAll(base: string) {
  const list = await db.select().from(businesses).where(eq(businesses.archived, false));
  const out: Record<string, unknown> = {};
  for (const b of list) {
    if (!b.marketingSettings?.since) {
      const since = new Date().toISOString();
      await db.update(businesses).set({ marketingSettings: { ...(b.marketingSettings ?? {}), since } }).where(eq(businesses.id, b.id));
      b.marketingSettings = { ...(b.marketingSettings ?? {}), since };
    }
    out[b.slug] = await runMarketing(b, base);
  }
  return out;
}

