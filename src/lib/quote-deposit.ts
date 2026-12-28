import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, Quote } from "@/db/schema";
import { nextInvoiceNumber, withTax } from "./invoice-new";
import { syncJobPaid } from "./job-paid";
import { paymentSchedule } from "./quote-math";
import { quoteSettings } from "./quotes";

/**
 * Bill one payment of an accepted quote's schedule (e.g. the deposit) on its job: an invoice for
 * that share of the price, with tax added as usual, due on receipt. Returns the invoice, or why not.
 */
export async function invoiceQuoteStage(b: Business, q: Quote, index: number, userId: string | null) {
  if (q.status !== "accepted") return { error: "Only an accepted quote's payments can be invoiced." };
  const jobId = q.jobId ?? (q.leadId ? (await db.select({ id: schema.jobs.id }).from(schema.jobs).where(eq(schema.jobs.leadId, q.leadId)).limit(1))[0]?.id : undefined);
  if (!jobId) return { error: "This quote has no job yet." };
  const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
  const plan = q.paymentPlan ?? quoteSettings(b).paymentPlan;
  const st = paymentSchedule(q.price, plan)[index];
  if (!st) return { error: "No such payment." };
  if (st.invoiceId) {
    const [inv] = await db.select({ status: schema.invoices.status }).from(schema.invoices).where(eq(schema.invoices.id, st.invoiceId));
    if (inv && inv.status !== "void") return { error: "That payment is already invoiced." };
  }
  const today = new Date().toISOString().slice(0, 10);
  const [inv] = await db
    .insert(schema.invoices)
    .values({
      businessId: b.id, contactId: job.contactId, jobId: job.id, number: await nextInvoiceNumber(b),
      description: `${st.label} (${st.percent}%) · quote ${q.number}`,
      ...withTax(st.amount, q.includeTax ? b : { taxRate: null, taxLabel: null }),
      status: "sent", issuedAt: today, dueAt: today, createdById: userId,
    })
    .returning();
  await syncJobPaid(job.id);
  const stages = (plan.stages ?? []).map((x, i) => (i === index ? { ...x, invoiceId: inv.id } : x));
  await db.update(schema.quotes).set({ paymentPlan: { ...plan, stages } }).where(eq(schema.quotes.id, q.id));
  return { invoice: inv };
}
