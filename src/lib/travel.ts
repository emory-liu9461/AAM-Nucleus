import { and, desc, eq, inArray, lt, ne, gte } from "drizzle-orm";
import { db, schema } from "@/db";

/*
 * Suggested travel and prep time around someone's time on site. There's no maps service here,
 * so the estimate learns from your own bookings: the travel you booked to this job before, then
 * to other jobs in the same town, then a sensible default. Everything rounds to 30 minutes and
 * can be changed before booking.
 */

const { scheduleEvents, eventStaff, jobs, contacts } = schema;

export const DEFAULT_TRAVEL = 30;
export const DEFAULT_PREP = 30;
const half = (m: number) => Math.max(30, Math.round(m / 30) * 30);

/** "12 Elm St, Oshawa, ON L1H 1A1" → "oshawa". */
export function townOf(address: string | null | undefined) {
  const parts = (address ?? "").split(",").map((p) => p.replace(/\b[A-Z]\d[A-Z]\s?\d[A-Z]\d\b|\b\d{5}(-\d{4})?\b/gi, "").replace(/\b(ON|QC|BC|AB|MB|SK|NS|NB|NL|PE|[A-Z]{2})\b$/, "").trim()).filter(Boolean);
  const t = parts.length > 1 ? parts[1] : parts[0] ?? "";
  return /\d/.test(t) && parts.length > 2 ? parts[2].toLowerCase() : t.toLowerCase();
}

async function jobTown(jobId: string) {
  const [r] = await db.select({ address: jobs.address, city: contacts.city }).from(jobs).innerJoin(contacts, eq(contacts.id, jobs.contactId)).where(eq(jobs.id, jobId));
  return (r?.city?.trim().toLowerCase() || townOf(r?.address)) ?? "";
}

const minutes = (e: { startsAt: Date; endsAt: Date }) => (e.endsAt.getTime() - e.startsAt.getTime()) / 60000;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, z) => a - z);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

/** How long it usually takes to get to this job, from your past travel bookings. */
export async function usualTravel(businessId: string, jobId: string): Promise<{ minutes: number; why: string }> {
  const here = await db.select({ startsAt: scheduleEvents.startsAt, endsAt: scheduleEvents.endsAt }).from(scheduleEvents).where(and(eq(scheduleEvents.jobId, jobId), eq(scheduleEvents.type, "travel"))).orderBy(desc(scheduleEvents.startsAt)).limit(10);
  if (here.length) return { minutes: half(median(here.map(minutes))), why: "same as your earlier trips to this job" };
  const town = await jobTown(jobId);
  if (town) {
    const past = await db
      .select({ startsAt: scheduleEvents.startsAt, endsAt: scheduleEvents.endsAt, address: jobs.address, city: contacts.city })
      .from(scheduleEvents)
      .innerJoin(jobs, eq(jobs.id, scheduleEvents.jobId))
      .innerJoin(contacts, eq(contacts.id, jobs.contactId))
      .where(and(eq(scheduleEvents.businessId, businessId), eq(scheduleEvents.type, "travel"), ne(jobs.id, jobId)))
      .orderBy(desc(scheduleEvents.startsAt))
      .limit(200);
    const same = past.filter((p) => (p.city?.trim().toLowerCase() || townOf(p.address)) === town);
    if (same.length) return { minutes: half(median(same.map(minutes))), why: `your usual trip to ${town.replace(/\b\w/g, (c) => c.toUpperCase())}` };
  }
  return { minutes: DEFAULT_TRAVEL, why: "default; it learns from the travel time you book" };
}

export type LeadTime = { travel: number; prep: number; why: string; fromJob: boolean; gapStart: Date | null };

/**
 * For one person starting on site at `startsAt`: where they're coming from that day. Coming from
 * another job, they're already loaded (no prep) and travel depends on whether it's the same town;
 * otherwise they start at the shop with prep, then the usual trip here.
 */
export async function leadTime(businessId: string, jobId: string, staffId: string, startsAt: Date, dayStart: Date, prep: number, usual: { minutes: number; why: string }): Promise<LeadTime> {
  const [prev] = await db
    .select({ e: scheduleEvents })
    .from(eventStaff)
    .innerJoin(scheduleEvents, eq(scheduleEvents.id, eventStaff.eventId))
    .where(and(eq(eventStaff.staffId, staffId), eq(scheduleEvents.businessId, businessId), inArray(scheduleEvents.type, ["job_work", "site_visit"]), gte(scheduleEvents.endsAt, dayStart), lt(scheduleEvents.endsAt, new Date(startsAt.getTime() + 1))))
    .orderBy(desc(scheduleEvents.endsAt))
    .limit(1);
  if (prev?.e.jobId && prev.e.jobId !== jobId) {
    const [a, z] = await Promise.all([jobTown(prev.e.jobId), jobTown(jobId)]);
    const travel = a && z && a === z ? 30 : Math.max(60, usual.minutes);
    return { travel, prep: 0, why: a && z && a === z ? "from their earlier job in the same town" : "from their earlier job in another town", fromJob: true, gapStart: prev.e.endsAt };
  }
  if (prev?.e.jobId === jobId) return { travel: 0, prep: 0, why: "already on this job earlier today", fromJob: true, gapStart: prev.e.endsAt };
  return { travel: usual.minutes, prep, why: usual.why, fromJob: false, gapStart: null };
}
