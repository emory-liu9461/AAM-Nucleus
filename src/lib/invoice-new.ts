import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, Job } from "@/db/schema";
import { jobPayment, syncJobPaid } from "./job-paid";

const { invoices, changeOrders } = schema;

/** The business's invoice prefix: its initials (APC for arcus-painting-co). */
export const invoicePrefix = (b: Pick<Business, "slug">) => b.slug.split("-").map((p) => p[0]).join("").toUpperCase().slice(0, 3);

/** The next invoice number: the prefix and one more than the highest so far (APC-2003). Deleting a bill never frees its number for reuse by a later one. */
export async function nextInvoiceNumber(b: Pick<Business, "id" | "slug">) {
  const prefix = invoicePrefix(b);
  const [{ top }] = await db
    .select({ top: sql<number | null>`max(substring(${invoices.number} from '-([0-9]+)$')::int)` })
    .from(invoices)
    .where(and(eq(invoices.businessId, b.id), sql`${invoices.number} ~ ${`^${prefix}-[0-9]+$`}`));
  return `${prefix}-${Math.max(2000, Number(top ?? 1999) + 1)}`;
}

/** The amount before tax plus the business's sales tax (Settings → Sales tax); a credit gets negative tax. */
export function withTax(subtotal: number, b: Pick<Business, "taxRate" | "taxLabel">) {
  const rate = Number(b.taxRate ?? 0);
  const taxAmount = rate > 0 ? Math.round((subtotal * rate) / 100) : 0;
  return { subtotal, taxAmount, taxLabel: rate > 0 ? `${b.taxLabel || "Tax"} ${rate}%` : null, amount: subtotal + taxAmount };
}

const FINAL_TERMS_DAYS = 15;

/**
 * The final bill: whatever of the contract (change orders included) hasn't been billed yet, as one
 * invoice due in 15 days, with the approved change orders not on a bill yet. Null when it's all billed.
 */
export async function billRemainder(b: Business, job: Pick<Job, "id" | "contactId" | "contractValue">, userId: string | null) {
  const p = await jobPayment(job);
  if (p.unbilled <= 0) return null;
  const cos = await db.select({ id: changeOrders.id, number: changeOrders.number }).from(changeOrders).where(and(eq(changeOrders.jobId, job.id), eq(changeOrders.status, "accepted"), sql`${changeOrders.invoiceId} is null`));
  const issued = new Date();
  const due = new Date(issued.getTime() + FINAL_TERMS_DAYS * 864e5);
  const description = [p.invoices ? "Final invoice: the balance of the contract" : "Final invoice", cos.length ? `includes change order${cos.length === 1 ? "" : "s"} ${cos.map((c) => c.number).join(", ")}` : null].filter(Boolean).join(" · ");
  const [inv] = await db
    .insert(invoices)
    .values({ businessId: b.id, contactId: job.contactId, jobId: job.id, number: await nextInvoiceNumber(b), description, ...withTax(p.unbilled, b), status: "sent", issuedAt: issued.toISOString().slice(0, 10), dueAt: due.toISOString().slice(0, 10), createdById: userId })
    .returning();
  if (cos.length) await db.update(changeOrders).set({ invoiceId: inv.id }).where(sql`${changeOrders.id} in (${sql.join(cos.map((c) => sql`${c.id}::uuid`), sql`, `)})`);
  await syncJobPaid(job.id);
  return inv;
}
