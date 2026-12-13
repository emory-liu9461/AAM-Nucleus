import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Invoice, Job } from "@/db/schema";

/*
 * Fully paid and Closed.
 *   Fully paid: the job's invoices cover the whole contract (before tax, change orders included) and
 *   are paid with confirmed payments (cash or cheque someone handed in counts once an owner confirms
 *   it). Set automatically, or by hand for money taken outside Nucleus.
 *   Closed: a completed job that's fully paid. It moves there by itself, and back to Completed if it
 *   stops being fully paid (a payment removed, a new invoice).
 */

const { jobs, invoices, payments } = schema;

/** Finished work: Completed, or Completed and paid (Closed). */
export const isDone = (status: string) => status === "completed" || status === "closed";
export const DONE_STATUSES = ["completed", "closed"] as const;

/**
 * Paid so far on an invoice, as the customer sees it: every recorded payment (cash or a cheque counts
 * as soon as it's recorded; Fully paid below waits for an owner to confirm those).
 */
export const invoicePaidSql = sql<number>`(select coalesce(sum(p.amount),0) from payments p where p.invoice_id = "invoices"."id")::int`;

export type Bill = { inv: Invoice; paid: number; left: number };

/** A job's live bills (not void), newest first, with what's paid and left on each. */
export async function jobBills(jobId: string): Promise<Bill[]> {
  const rows = await db.select({ inv: invoices, paid: invoicePaidSql }).from(invoices).where(and(eq(invoices.jobId, jobId), sql`${invoices.status} <> 'void'`)).orderBy(desc(invoices.createdAt));
  return rows.map((r) => ({ inv: r.inv, paid: Number(r.paid), left: Math.max(0, r.inv.amount - Number(r.paid)) }));
}

/** The bill to show or send: the one given (a new final bill), else the newest still owing, else the newest. */
export const currentBill = (bills: Bill[], id?: string | null) => bills.find((b) => b.inv.id === id) ?? bills.find((b) => b.left > 0) ?? bills[0];

/** What's been billed and paid on a job (cents). */
export async function jobPayment(job: Pick<Job, "id" | "contractValue">) {
  const live = and(eq(invoices.jobId, job.id), sql`${invoices.status} <> 'void'`);
  const [[r], [p]] = await Promise.all([
    db
      .select({
        count: sql<number>`count(*)::int`,
        billed: sql<number>`coalesce(sum(${invoices.amount}),0)::int`,
        billedBeforeTax: sql<number>`coalesce(sum(coalesce(${invoices.subtotal}, ${invoices.amount})),0)::int`,
      })
      .from(invoices)
      .where(live),
    db
      .select({
        paid: sql<number>`coalesce(sum(${payments.amount}) filter (where ${payments.confirmedAt} is not null),0)::int`,
        waiting: sql<number>`coalesce(sum(${payments.amount}) filter (where ${payments.confirmedAt} is null),0)::int`,
      })
      .from(payments)
      .innerJoin(invoices, eq(invoices.id, payments.invoiceId))
      .where(live),
  ]);
  const billed = Number(r.billed), paid = Number(p.paid);
  const unbilled = Math.max(0, job.contractValue - Number(r.billedBeforeTax));
  // A dollar of slack for rounding between the quote and the invoices.
  const fully = Number(r.count) > 0 && paid >= billed && unbilled <= 100;
  return { invoices: Number(r.count), billed, paid, waiting: Number(p.waiting), owing: Math.max(0, billed - paid), unbilled: unbilled <= 100 ? 0 : unbilled, fully };
}

/**
 * Work out Fully paid (unless it was set by hand) and move the job between Completed and Closed.
 * Call after anything that changes the job's invoices or payments, or its status.
 */
export async function syncJobPaid(jobId: string) {
  const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId));
  if (!job) return null;
  let paidAt = job.paidAt;
  if (!job.paidManually) {
    const p = await jobPayment(job);
    if (p.fully && !paidAt) paidAt = new Date();
    if (!p.fully) paidAt = null;
  }
  const status = job.status === "completed" && paidAt ? "closed" : job.status === "closed" && !paidAt ? "completed" : job.status;
  const changed = paidAt?.getTime() !== job.paidAt?.getTime() || status !== job.status;
  if (changed) {
    await db
      .update(jobs)
      .set({
        paidAt,
        ...(paidAt ? {} : { paidById: null }),
        status,
        closedAt: status === "closed" ? job.closedAt ?? new Date() : null,
      })
      .where(eq(jobs.id, jobId));
  }
  return { status, paid: Boolean(paidAt), closed: status === "closed" && job.status !== "closed", reopened: job.status === "closed" && status !== "closed" };
}

/** After a payment or invoice change: the invoice's job, if it has one. */
export async function syncInvoiceJob(invoiceId: string) {
  const [inv] = await db.select({ jobId: invoices.jobId }).from(invoices).where(eq(invoices.id, invoiceId));
  return inv?.jobId ? syncJobPaid(inv.jobId) : null;
}

/** Mark a job fully paid by hand (money taken outside Nucleus), or go back to working it out from the invoices. */
export async function setJobPaid(jobId: string, paid: boolean, userId: string) {
  await db
    .update(jobs)
    .set(paid ? { paidManually: true, paidAt: sql`coalesce(${jobs.paidAt}, now())`, paidById: userId } : { paidManually: false, paidAt: null, paidById: null })
    .where(eq(jobs.id, jobId));
  return syncJobPaid(jobId);
}
