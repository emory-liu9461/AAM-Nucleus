import { and, eq, gt, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, Job } from "@/db/schema";
import { cancelCrewInvites } from "./staff";
import { moneyExact } from "./format";

const { jobs, invoices, leads, payments, quotes, scheduleEvents } = schema;

/** Money recorded against the job's bills, void ones included: a job with any payment is real history and can't be deleted. */
export async function jobPaidTotal(jobId: string) {
  const [{ paid }] = await db
    .select({ paid: sql<number>`coalesce(sum(${payments.amount}), 0)` })
    .from(payments)
    .innerJoin(invoices, eq(invoices.id, payments.invoiceId))
    .where(eq(invoices.jobId, jobId));
  return Number(paid);
}

/**
 * Delete a job outright (test jobs, duplicates): its crew bookings (crew told it's cancelled), bills,
 * quotes made for it, plan, photos and chat go with it. The request and customer stay.
 * Refused when payments are recorded: close the job out instead so the money keeps its history.
 */
export async function removeJob(b: Business, job: Pick<Job, "id" | "name" | "leadId">, opts: { deleteRequest?: boolean } = {}): Promise<{ error?: string }> {
  const paid = await jobPaidTotal(job.id);
  if (paid > 0) return { error: `${job.name} has ${moneyExact(paid)} in payments recorded, so it can't be deleted. Close it out instead (bottom of the job page).` };
  // Bookings still to come: the crew gets the cancellation (all at once).
  const upcoming = await db.select({ id: scheduleEvents.id }).from(scheduleEvents).where(and(eq(scheduleEvents.jobId, job.id), eq(scheduleEvents.businessId, b.id), gt(scheduleEvents.endsAt, new Date())));
  await Promise.allSettled(upcoming.map((e) => cancelCrewInvites(b, e.id).catch((err) => console.error("cancel invite:", err))));
  await db.delete(invoices).where(eq(invoices.jobId, job.id));
  await db.delete(quotes).where(and(eq(quotes.jobId, job.id), eq(quotes.businessId, b.id)));
  await db.delete(jobs).where(and(eq(jobs.id, job.id), eq(jobs.businessId, b.id)));
  // The request it came from: with no job left it isn't won any more (so Sales won and the close rate
  // drop it). It's deleted too when asked, otherwise reopened where it stands.
  if (job.leadId) {
    const [left] = await db.select({ id: jobs.id }).from(jobs).where(eq(jobs.leadId, job.leadId)).limit(1);
    if (!left) {
      if (opts.deleteRequest) {
        await db.delete(quotes).where(and(eq(quotes.leadId, job.leadId), eq(quotes.businessId, b.id)));
        await db.delete(leads).where(and(eq(leads.id, job.leadId), eq(leads.businessId, b.id)));
      } else {
        const [open] = await db.select({ id: quotes.id }).from(quotes).where(and(eq(quotes.leadId, job.leadId), sql`${quotes.status} in ('draft','approved','sent')`)).limit(1);
        await db.update(leads).set({ stage: open ? "estimate_sent" : "contacted", closedAt: null }).where(and(eq(leads.id, job.leadId), eq(leads.businessId, b.id), eq(leads.stage, "won")));
      }
    }
  }
  return {};
}
