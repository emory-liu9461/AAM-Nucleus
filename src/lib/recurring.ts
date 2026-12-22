import { and, asc, eq, gt, gte, isNotNull, lt, notInArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, Contact, Job, Recurring } from "@/db/schema";
import { addDays, atLocal, businessTz, fmtYmd, localDay } from "./calendar";
import { nextInvoiceNumber, withTax } from "./invoice-new";
import { syncJobPaid } from "./job-paid";
import { fmtDue, moneyExact } from "./format";
import { greetingName } from "./names";
import { cardPaymentsOn } from "./stripe";
import { payWaysText } from "./payments";
import { toE164, twilioConfigured } from "./twilio";
import { phoneSettings, sendBusinessSms } from "./sms";
import { emailSettings, postmarkConfigured, sendBusinessEmail } from "./email";
import { postTeamNote } from "./team-chat";

/*
 * Recurring service (weekly cleaning, lawn care…): a job carries a visit plan. Its visits are put on the
 * schedule eight weeks ahead and topped up daily; past visits are billed after each visit or monthly.
 */

const { jobs, scheduleEvents, eventStaff, invoices, contacts, businesses } = schema;
export const AHEAD_DAYS = 56;
export const EVERY_LABEL: Record<Recurring["every"], string> = { 1: "Weekly", 2: "Every 2 weeks", 4: "Every 4 weeks" };

export const recurringOffered = (b: Pick<Business, "workflowSettings">) => Boolean(b.workflowSettings?.recurring);
export const seriesActive = (r: Recurring | null | undefined): boolean => Boolean(r && !r.paused && !r.stoppedAt);

const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);

/** Visit days of the plan between two days (inclusive), skipped ones left out. */
export function visitDays(r: Recurring, from: string, to: string) {
  const out: string[] = [];
  const step = r.every * 7;
  const last = r.until && r.until < to ? r.until : to;
  let d = r.firstDate;
  if (from > d) d = addDays(r.firstDate, Math.ceil(dayDiff(r.firstDate, from) / step) * step);
  for (; d <= last; d = addDays(d, step)) if (!r.skipped?.includes(d)) out.push(d);
  return out;
}

/** Put the plan's visits on the schedule up to eight weeks ahead (with its crew). Safe to run repeatedly. */
export async function fillSeries(b: Business, job: Pick<Job, "id" | "name" | "contactId" | "leadId" | "recurring" | "status">) {
  const r = job.recurring;
  if (!r || !seriesActive(r) || ["closed", "cancelled"].includes(job.status)) return 0;
  const tz = businessTz(b);
  const today = localDay(new Date(), tz);
  const to = addDays(today, AHEAD_DAYS);
  const from = r.filledTo && r.filledTo >= today ? addDays(r.filledTo, 1) : today;
  const have = new Set(
    (await db.select({ s: scheduleEvents.startsAt }).from(scheduleEvents).where(and(eq(scheduleEvents.jobId, job.id), eq(scheduleEvents.recurring, true), gte(scheduleEvents.startsAt, atLocal(from, "00:00", tz)))))
      .map((e) => localDay(e.s, tz)),
  );
  const title = `${job.name} · ${EVERY_LABEL[r.every].toLowerCase()} service`;
  let made = 0;
  for (const d of visitDays(r, from, to)) {
    if (have.has(d)) continue;
    const startsAt = atLocal(d, r.time, tz);
    if (startsAt <= new Date()) continue;
    const [ev] = await db
      .insert(scheduleEvents)
      .values({ businessId: b.id, jobId: job.id, leadId: job.leadId, contactId: job.contactId, title, type: "job_work", startsAt, endsAt: new Date(startsAt.getTime() + r.minutes * 60000), recurring: true })
      .returning({ id: scheduleEvents.id });
    if (r.staffIds?.length) await db.insert(eventStaff).values(r.staffIds.map((staffId) => ({ eventId: ev.id, staffId }))).onConflictDoNothing();
    made++;
  }
  await db.update(jobs).set({ recurring: { ...r, filledTo: to } }).where(eq(jobs.id, job.id));
  return made;
}

/** Take the plan's upcoming visits off the schedule (before changing or stopping it). */
export async function clearUpcoming(jobId: string) {
  await db.delete(scheduleEvents).where(and(eq(scheduleEvents.jobId, jobId), eq(scheduleEvents.recurring, true), gt(scheduleEvents.startsAt, new Date())));
}

/** The plan's visits on the schedule from now on. */
export async function upcomingVisits(jobId: string, limit = 8) {
  return db
    .select()
    .from(scheduleEvents)
    .where(and(eq(scheduleEvents.jobId, jobId), eq(scheduleEvents.recurring, true), gt(scheduleEvents.startsAt, new Date())))
    .orderBy(asc(scheduleEvents.startsAt))
    .limit(limit);
}

/**
 * Bill visits that have happened. "visit": one invoice per visit day once it's past. "month": on or after the
 * 1st, one invoice for the previous months' visits. A visit counts if it is (still) on the schedule.
 */
export async function billSeries(b: Business, job: Job, base: string | null) {
  const r = job.recurring;
  if (!r || r.billing === "none" || r.perVisit <= 0) return [];
  const tz = businessTz(b);
  const today = localDay(new Date(), tz);
  const billedTo = r.billedTo ?? addDays(r.firstDate, -1);
  // Visits due for billing end yesterday (per visit) or at the end of last month (monthly).
  const upTo = r.billing === "visit" ? addDays(today, -1) : addDays(`${today.slice(0, 7)}-01`, -1);
  if (upTo <= billedTo) return [];
  const rows = await db
    .select({ s: scheduleEvents.startsAt })
    .from(scheduleEvents)
    .where(and(eq(scheduleEvents.jobId, job.id), eq(scheduleEvents.recurring, true), gte(scheduleEvents.startsAt, atLocal(addDays(billedTo, 1), "00:00", tz)), lt(scheduleEvents.startsAt, atLocal(addDays(upTo, 1), "00:00", tz))))
    .orderBy(asc(scheduleEvents.startsAt));
  const days = [...new Set(rows.map((e) => localDay(e.s, tz)))];
  const groups = r.billing === "visit" ? days.map((d) => [d]) : days.length ? [days] : [];
  const made: string[] = [];
  for (const g of groups) {
    const subtotal = g.length * r.perVisit;
    const what = g.map((d) => fmtYmd(d, { month: "short", day: "numeric" })).join(", ");
    const description = `${EVERY_LABEL[r.every]} service: ${what}${g.length > 1 ? ` (${g.length} visits × ${moneyExact(r.perVisit)})` : ""}`;
    const issued = new Date();
    const [inv] = await db
      .insert(invoices)
      .values({ businessId: b.id, contactId: job.contactId, jobId: job.id, number: await nextInvoiceNumber(b), description, ...withTax(subtotal, b), status: "sent", issuedAt: issued.toISOString().slice(0, 10), dueAt: new Date(issued.getTime() + 15 * 864e5).toISOString().slice(0, 10) })
      .returning();
    made.push(inv.number);
    if (base) await sendBill(b, job, inv, base);
  }
  await db.update(jobs).set({ recurring: { ...r, billedTo: upTo }, contractValue: sql`${jobs.contractValue} + ${days.length * r.perVisit}` }).where(eq(jobs.id, job.id));
  if (made.length) {
    await syncJobPaid(job.id);
    await postTeamNote(b.id, { jobId: job.id, leadId: job.leadId }, `🧾 Recurring service billed: invoice${made.length > 1 ? "s" : ""} ${made.join(", ")} (${days.length} visit${days.length === 1 ? "" : "s"}).`);
  }
  return made;
}

/** Text and email the customer the invoice's pay link. */
async function sendBill(b: Business, job: Job, inv: typeof invoices.$inferSelect, base: string) {
  const [c] = await db.select().from(contacts).where(eq(contacts.id, job.contactId));
  if (!c) return;
  const text = `Hi ${greetingName(c as Contact)}, here's invoice ${inv.number} from ${b.name} for ${moneyExact(inv.amount)} (${inv.description}), due ${fmtDue(inv.dueAt)}. View and pay ${payWaysText(b, cardPaymentsOn(b))}: ${base}/pay/${inv.payToken}`;
  const phone = toE164(c.phone);
  if (phone && !c.smsOptOut && phoneSettings(b).number && twilioConfigured()) await sendBusinessSms(b, phone, text, { contactId: c.id, author: "system" }).catch(() => null);
  if (c.email && emailSettings(b).fromAddress && postmarkConfigured()) await sendBusinessEmail(b, c.email, `Invoice ${inv.number} from ${b.name}`, text, { contactId: c.id, author: "system", automated: true }).catch(() => null);
}

/** Daily: top up the schedule and bill past visits for every business that offers recurring service. */
export async function runRecurringDaily(base: string | null) {
  const list = await db.select().from(businesses).where(and(eq(businesses.archived, false), sql`(${businesses.workflowSettings}->>'recurring')::boolean is true`));
  let visits = 0;
  const bills: string[] = [];
  for (const b of list) {
    const rows = await db.select().from(jobs).where(and(eq(jobs.businessId, b.id), isNotNull(jobs.recurring), notInArray(jobs.status, ["cancelled"])));
    for (const job of rows) {
      bills.push(...(await billSeries(b, job, base).catch(() => [])));
      const [fresh] = await db.select().from(jobs).where(eq(jobs.id, job.id));
      if (fresh && fresh.status !== "closed") visits += await fillSeries(b, fresh).catch(() => 0);
    }
  }
  return { visits, bills: bills.length };
}

/** When the next bill goes out, for the job page. */
export function nextBillingDay(r: Recurring, today: string) {
  if (r.billing === "none") return null;
  if (r.billing === "visit") return "the day after each visit";
  const [y, m] = today.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  return fmtYmd(next, { month: "long", day: "numeric" });
}

