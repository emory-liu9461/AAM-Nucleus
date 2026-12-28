import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Quote, QuoteItems } from "@/db/schema";
import { nextQuoteNumber, quoteSettings } from "@/lib/quotes";
import { quoteTotals } from "@/lib/quote-math";

/** Close the app's database connections, so the test process can finish. */
export const closeDb = () => db.$client.end();

/** A business of its own for each test, so tests never see each other's rows. HST 13% and Toronto time unless changed. */
export async function makeBusiness(values: Partial<typeof schema.businesses.$inferInsert> = {}) {
  const [b] = await db.insert(schema.businesses).values({ name: "Arcus Painting Co", slug: `arcus-painting-co-${randomUUID()}`, trade: "Painting", taxRate: "13", taxLabel: "HST", assistant: { timezone: "America/Toronto" }, ...values }).returning();
  return b;
}

export async function makeContact(businessId: string, values: Partial<typeof schema.contacts.$inferInsert> = {}) {
  const [c] = await db.insert(schema.contacts).values({ businessId, firstName: "Sarah", lastName: "Miller", ...values }).returning();
  return c;
}

export async function makeJob(businessId: string, contactId: string, values: Partial<typeof schema.jobs.$inferInsert> = {}) {
  const [j] = await db.insert(schema.jobs).values({ businessId, contactId, name: "Kitchen repaint", ...values }).returning();
  return j;
}

export const getJob = async (id: string) => (await db.select().from(schema.jobs).where(eq(schema.jobs.id, id)))[0];
export const getQuote = async (id: string) => (await db.select().from(schema.quotes).where(eq(schema.quotes.id, id)))[0];
export const jobInvoices = (jobId: string) => db.select().from(schema.invoices).where(eq(schema.invoices.jobId, jobId)).orderBy(schema.invoices.number);

/** $700 of cost (2 people × 5 h × $50, 4 gallons at $50), so $1,000 at a 30% margin. */
export const ITEMS: QuoteItems = {
  labour: [{ description: "Walls", workers: 2, hours: 5, rate: 50, kind: "work" }],
  materials: [{ name: "Paint", unit: "gallon", qty: 4, unitCost: 50 }],
  other: [],
  travel: null,
};

/** A quote priced the way the app saves one, ready for the customer to accept. */
export async function makeQuote(b: Awaited<ReturnType<typeof makeBusiness>>, contactId: string, values: Partial<typeof schema.quotes.$inferInsert> = {}): Promise<Quote> {
  const t = quoteTotals(ITEMS, { marginType: "percent", marginValue: 30, taxRate: b.taxRate });
  const [q] = await db
    .insert(schema.quotes)
    .values({
      businessId: b.id, contactId, number: await nextQuoteNumber(b), title: "Kitchen repaint", status: "sent", items: ITEMS,
      cost: t.cost, listPrice: t.listPrice, discount: t.discount, price: t.price, taxAmount: t.tax, total: t.total,
      paymentPlan: quoteSettings(b).paymentPlan, ...values,
    })
    .returning();
  return q;
}
