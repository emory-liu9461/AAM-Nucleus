import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { addDays, businessTz, localDay } from "./calendar";
import { dayToDate, jobQuote, planStart, workCrewIds } from "./checklist";
import { itemKind, syncChecklistBookings } from "./checklist-bookings";
import { ON_SITE, kindOf, quoteDays } from "./quote-math";
import { quoteSettings } from "./quotes";

/*
 * Fit the job's plan to the quote: the crew is on site for the quoted on-site hours and no more.
 *   days      = the quoted time to complete (or, with a different crew size than quoted, the
 *               on-site hours over that crew working 8-hour days)
 *   each day  = the on-site hours split evenly over the crew and the days, starting at the customer's
 *               "from" hour (or 8:30), moved earlier if it would run past their "finish by"
 *   prep and travel are paid time, so they always get times before the day: the quote's hours for
 *               them, else 30 minutes of prep and the business's usual drive; material pickups take
 *               the quote's pickup hours (none quoted: no time)
 * Items already ticked off are left alone.
 */

const { jobChecklistItems: items, jobs } = schema;
const mins = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3);
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const half = (m: number) => Math.round(m / 30) * 30; // the plan works in 30-minute steps
const clampDay = (m: number) => Math.max(6 * 60, Math.min(21 * 60, m));

export async function fitPlanToQuote(jobId: string, opts: { userId?: string | null; onlyIfUnapproved?: boolean } = {}) {
  const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId));
  if (!job) return { error: "Job not found." };
  if (opts.onlyIfUnapproved && (job.checklistApprovedAt || job.status !== "scheduled")) return { error: "The plan is already approved." };
  const q = await jobQuote(job);
  const lines = q?.items.labour ?? [];
  const onSite = lines.filter((l) => ON_SITE.includes(kindOf(l)));
  const H = onSite.reduce((s, l) => s + (Number(l.workers) || 1) * (Number(l.hours) || 0), 0);
  if (!q || H <= 0) return { error: "The quote has no on-site labour hours to plan from." };
  const kindHours = (k: string) => lines.filter((l) => kindOf(l) === k).reduce((s, l) => s + (Number(l.workers) || 1) * (Number(l.hours) || 0), 0);
  const N = Math.max(1, ...onSite.map((l) => Number(l.workers) || 1));
  const crew = await workCrewIds(jobId);
  const C = crew.length || N;
  const quoted = quoteDays(q) ?? Math.ceil(H / (N * 8));
  let D = Math.min(30, Math.max(1, C === N ? quoted : Math.ceil(H / (C * 8))));
  // The customer's hours win: when a day's work won't fit between their "from" and "finish by", add days.
  const window = job.preferredFrom && job.preferredTo ? mins(job.preferredTo) - mins(job.preferredFrom) : 0;
  if (window >= 60 && (H * 60) / (C * D) > window) D = Math.min(30, Math.ceil((H * 60) / (C * window)));
  // Each person's on-site minutes a day (in 30-minute steps, never more than their window).
  const perDay = Math.min(window >= 60 ? window : 12 * 60, Math.max(60, half((H * 60) / (C * D))));
  let S = mins(job.preferredFrom ?? "08:30");
  if (job.preferredTo && S + perDay > mins(job.preferredTo)) S = clampDay(half(mins(job.preferredTo) - perDay));
  const E = clampDay(S + perDay);
  // Prep and travel are paid time, so they're always on the plan: the quote's minutes, else the usual ones.
  const [biz] = await db.select().from(schema.businesses).where(eq(schema.businesses.id, job.businessId));
  const usual = quoteSettings(biz);
  const travel = Math.max(30, half(Number(q.items.travel?.minutes) || usual.travelMinutes));
  const prepH = kindHours("prep");
  const prep = prepH > 0 ? Math.max(30, half((prepH * 60) / C)) : 30;
  const pickupH = kindHours("pickup");
  const pickup = pickupH > 0 ? Math.max(30, half(pickupH * 60)) : 0;

  const [b] = await db.select().from(schema.businesses).where(eq(schema.businesses.id, job.businessId));
  // Dates someone set by hand stay; otherwise the plan starts on the customer's date.
  let start = (job.datesSet ? job.startDate : null) ?? job.preferredStart ?? job.startDate ?? planStart(job, localDay(new Date(), businessTz(b)));
  // A start on a day they don't want (a Saturday for "weekdays only") moves to the next day that suits them.
  const weekend = (d: string) => [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay());
  if (!job.datesSet && job.preferredDays === "weekdays") while (weekend(start)) start = addDays(start, 1);
  if (!job.datesSet && job.preferredDays === "weekends") while (!weekend(start)) start = addDays(start, 1);
  const list = await db.select().from(items).where(eq(items.jobId, jobId));
  let changed = 0;
  for (const i of list.filter((x) => x.position >= 0 && !x.doneAt)) {
    const kind = itemKind(i);
    let slot: { startDay: number; endDay: number; from: number | null; to: number | null };
    if (kind === "materials") slot = { startDay: 0, endDay: 0, from: pickup ? 15 * 60 : null, to: pickup ? clampDay(15 * 60 + pickup) : null };
    else if (kind === "prep") slot = { startDay: 1, endDay: 1, from: prep ? clampDay(S - travel - prep) : null, to: prep ? clampDay(S - travel) : null };
    else if (kind === "travel") slot = { startDay: 1, endDay: 1, from: travel ? clampDay(S - travel) : null, to: travel ? S : null };
    else if (i.section === "Set-up" || i.section === "Protection" || i.section === "Materials") slot = { startDay: 1, endDay: 1, from: S, to: Math.min(E, S + 60) };
    else if (i.section === "Finish") slot = { startDay: D, endDay: D, from: Math.max(S, E - 90), to: E };
    else slot = { startDay: 1, endDay: D, from: S, to: E };
    await db
      .update(items)
      .set({
        startDay: slot.startDay,
        endDay: slot.endDay,
        startTime: slot.from == null ? null : hm(slot.from),
        endTime: slot.to == null ? null : hm(slot.to),
        startDate: dayToDate(start, slot.startDay),
        dueDate: dayToDate(start, slot.endDay),
      })
      .where(eq(items.id, i.id));
    changed++;
  }
  await db.update(jobs).set({ startDate: start, endDate: addDays(start, D - 1), workHours: String(Math.round(H * 2) / 2) }).where(eq(jobs.id, jobId));
  await syncChecklistBookings(jobId, { userId: opts.userId ?? null });
  return { changed, days: D, crew: C, hours: Math.round(H * 2) / 2, from: hm(S), to: hm(E) };
}
