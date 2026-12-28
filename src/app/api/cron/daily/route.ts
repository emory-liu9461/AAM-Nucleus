import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { safeEqual } from "@/lib/auth";
import { sendReviewReminders } from "@/lib/reviews";
import { syncBusinessSocial } from "@/lib/social-sync";
import { sendReminders, sendStartedMessages } from "@/lib/workflow";
import { advanceStartedJobs } from "@/lib/jobs";
import { publishDuePosts } from "@/lib/social-posts";
import { runMarketingAll } from "@/lib/marketing";
import { runWeeklyReviews } from "@/lib/weekly-review";
import { importReviewsAll } from "@/lib/review-import";
import { planWeeksDue } from "@/lib/post-agent";
import { readNewIntake } from "@/lib/intake-scope";
import { autoQuoteSweep } from "@/lib/auto-quote";
import { aiProvider } from "@/lib/ai-provider";
import { appBase } from "@/lib/twilio";
import { photoCleanupDaily } from "@/lib/photo-archive";
import { localDay } from "@/lib/calendar";
import { unconfirmedVisitsSoon } from "@/lib/contact-check";
import { runRecurringDaily } from "@/lib/recurring";
import { buildProspectListsAll } from "@/lib/prospects";
import { sendMorningBriefs, weatherCheckAll } from "@/lib/flow-daily";

/* Daily jobs (Vercel Cron, see vercel.json): social stats sync, review reminders and customer "see you tomorrow" reminders. */
export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const given = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!secret || !safeEqual(given, secret)) return new Response("Unauthorized", { status: 401 });
  const list = await db.selectDistinct({ id: schema.socialAccounts.businessId }).from(schema.socialAccounts)
    .innerJoin(schema.businesses, eq(schema.businesses.id, schema.socialAccounts.businessId)).where(eq(schema.businesses.archived, false));
  const social: Record<string, unknown> = {};
  for (const b of list) social[b.id] = await syncBusinessSocial(b);
  // After the sync, so new Google reviews make it onto the websites today.
  const siteReviews = await importReviewsAll().catch((e) => ({ error: String(e) }));
  const reviews = await sendReviewReminders();
  const recurring = await runRecurringDaily(appBase(req.headers)).catch((e) => ({ error: String(e) }));
  const customerReminders = await sendReminders();
  const jobsStarted = await advanceStartedJobs();
  const startedMessages = await sendStartedMessages();
  const socialPosts = await publishDuePosts(appBase(req.headers));
  // Marketing autopilot: post drafts, reviews, referral reminders, quote follow-ups, win-backs, monthly summary.
  const marketing = await runMarketingAll(appBase(req.headers)).catch((e) => ({ error: String(e) }));
  const weeklyReview = await runWeeklyReviews().catch((e) => ({ error: String(e) }));
  // Today's cold email / call list for businesses that turned it on.
  const prospects = await buildProspectListsAll().catch((e) => ({ error: String(e) }));
  // Weekly post planner (Claude + Buffer) for businesses that switched it on.
  const planner = await planWeeksDue().catch((e) => ({ error: String(e) }));
  // Job intake catch-up: new customer messages on early requests read into their draft job descriptions.
  const intake: Record<string, unknown> = {};
  if (aiProvider()) {
    for (const b of await db.select().from(schema.businesses).where(eq(schema.businesses.archived, false))) {
      const n = await readNewIntake(b).catch((e) => String(e));
      if (n) intake[b.slug] = n;
    }
  }
  // Requests that became quotable (and the drafts that were missed): a quote for a manager to approve.
  const autoQuotes: Record<string, number> = {};
  for (const b of await db.select().from(schema.businesses).where(eq(schema.businesses.archived, false))) {
    const r = await autoQuoteSweep(b).catch(() => ({ drafted: 0 }));
    if (r.drafted) autoQuotes[b.slug] = r.drafted;
  }
  // Old photos: reminders 30 and 7 days before the yearly clean-up, and the clean-up on its day.
  const photos = await photoCleanupDaily(localDay(new Date(), "America/Toronto")).catch((e) => ({ error: String(e) }));
  // Site visits in the next day and a half whose customer hasn't confirmed the request (anti-prank).
  const unconfirmed = await unconfirmedVisitsSoon().catch((e) => String(e));
  // Rain, cold or wind on outdoor work in the next 3 days; then the owner's brief (if the frequent run hasn't sent it).
  const weather = await weatherCheckAll().catch((e) => String(e));
  const brief = await sendMorningBriefs().catch((e) => String(e));
  return Response.json({ ok: true, weather, brief, unconfirmed, recurring, social, reviews, customerReminders, jobsStarted, startedMessages, socialPosts, siteReviews, marketing, weeklyReview, prospects, planner, intake, autoQuotes, photos });
}
