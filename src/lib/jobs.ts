import { redatePlan } from "./checklist";
import { syncChecklistBookings } from "./checklist-bookings";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business } from "@/db/schema";
import { addDays, businessTz, localDay, isCrewOnly } from "./calendar";

/*
 * Keeps jobs in step with the schedule:
 *  - a job's start and end dates follow the work scheduled for it (first day to last day);
 *  - a Scheduled job becomes In progress once its first scheduled work has started.
 */

const { jobs, scheduleEvents } = schema;

/** Set the job's dates from its schedule (when it has any). */
export async function syncJobDates(b: Business, jobId: string | null | undefined) {
  if (!jobId) return;
  const tz = businessTz(b);
  const all = await db.select({ startsAt: scheduleEvents.startsAt, days: scheduleEvents.days, type: scheduleEvents.type }).from(scheduleEvents).where(and(eq(scheduleEvents.jobId, jobId), eq(scheduleEvents.businessId, b.id)));
  // A pickup the day before isn't the start of the job: count time on site, where there is some.
  const events = all.some((e) => !isCrewOnly(e.type)) ? all.filter((e) => !isCrewOnly(e.type)) : all;
  if (!events.length) return;
  const starts = events.map((e) => localDay(e.startsAt, tz)).sort();
  const ends = events.map((e) => addDays(localDay(e.startsAt, tz), Math.max(1, e.days) - 1)).sort();
  let startDate = starts[0];
  let endDate = ends[ends.length - 1];
  // Dates picked by hand are the job's window: bookings can widen it, never shrink it.
  const [j] = await db.select({ datesSet: jobs.datesSet, startDate: jobs.startDate, endDate: jobs.endDate }).from(jobs).where(eq(jobs.id, jobId));
  if (j?.datesSet) {
    if (j.startDate && j.startDate < startDate) startDate = j.startDate;
    if (j.endDate && j.endDate > endDate) endDate = j.endDate;
  }
  await db
    .update(jobs)
    .set({ startDate, endDate })
    .where(and(eq(jobs.id, jobId), eq(jobs.businessId, b.id), sql`${jobs.status} not in ('completed','closed','cancelled')`));
  // Planned items moved with the dates: their crew bookings move too.
  if (await redatePlan(jobId)) await syncChecklistBookings(jobId, { skipDates: true });
}

/** Scheduled jobs whose work has started -> In progress. Returns how many changed. */
export async function advanceStartedJobs(businessId?: string) {
  const rows = await db
    .update(jobs)
    .set({ status: "in_progress" })
    .where(
      and(
        eq(jobs.status, "scheduled"),
        businessId ? eq(jobs.businessId, businessId) : sql`true`,
        sql`exists (select 1 from ${scheduleEvents} e where e.job_id = ${jobs.id} and e.starts_at <= now())`,
      ),
    )
    .returning({ id: jobs.id });
  return rows.length;
}
