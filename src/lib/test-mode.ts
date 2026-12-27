import { and, count, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business } from "@/db/schema";

/*
 * Trying Nucleus out safely.
 * - Test mode (per business): every email and text meant for a customer goes to the owner's test
 *   email / phone instead, marked with who it was for. Staff alerts are unchanged.
 * - Test customers (leads.isTest): pretend customers for walking through the whole flow. They're
 *   kept out of the dashboard and marketing numbers, and "Remove test customers" deletes them.
 */

export function testSettings(b: Pick<Business, "testSettings" | "email" | "phoneSettings">) {
  const t = b.testSettings ?? {};
  return {
    on: Boolean(t.on),
    email: t.email?.trim() || b.email || "",
    phone: t.phone?.trim() || b.phoneSettings?.forwardTo?.[0] || "",
  };
}

/** Where a customer email really goes: the test address in test mode. Null = don't send (no test address). */
export function testEmailTarget(b: Business, to: string, subject: string): { to: string; subject: string } | null {
  const t = testSettings(b);
  if (!t.on || to.toLowerCase() === t.email.toLowerCase()) return { to, subject };
  if (!t.email) return null;
  return { to: t.email, subject: `[TEST for ${to}] ${subject}` };
}

/** Where a customer text really goes: the test phone in test mode. Null = don't send (no test phone). */
export function testSmsTarget(b: Business, to: string, body: string): { to: string; body: string } | null {
  const t = testSettings(b);
  const digits = (s: string) => s.replace(/\D/g, "").slice(-10);
  if (!t.on || digits(to) === digits(t.phone)) return { to, body };
  if (!t.phone) return null;
  return { to: t.phone, body: `[TEST for ${to}] ${body}` };
}

/** Leads that are real customers (SQL condition), for the stats. */
export const realLead = sql`not ${schema.leads.isTest}`;
/** Jobs, bills and payments that don't belong to a test customer. */
export const realJob = sql`not exists (select 1 from leads tl where tl.id = ${schema.jobs.leadId} and tl.is_test)`;
export const realInvoice = sql`not exists (select 1 from jobs tj join leads tl on tl.id = tj.lead_id where tj.id = ${schema.invoices.jobId} and tl.is_test)`;
export const realPayment = sql`not exists (select 1 from invoices ti join jobs tj on tj.id = ti.job_id join leads tl on tl.id = tj.lead_id where ti.id = ${schema.payments.invoiceId} and tl.is_test)`;

/** Delete every test customer of a business with everything made for them (jobs, quotes, bills, payments). */
export async function removeTestCustomers(b: Business) {
  const { leads, jobs, invoices, payments, quotes, contacts, scheduleEvents } = schema;
  const test = await db.select({ id: leads.id, contactId: leads.contactId }).from(leads).where(and(eq(leads.businessId, b.id), eq(leads.isTest, true)));
  if (!test.length) return 0;
  const leadIds = test.map((l) => l.id);
  const contactIds = [...new Set(test.map((l) => l.contactId))];
  const jobIds = (await db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.businessId, b.id), inArray(jobs.leadId, leadIds)))).map((j) => j.id);
  if (jobIds.length) {
    const invIds = (await db.select({ id: invoices.id }).from(invoices).where(inArray(invoices.jobId, jobIds))).map((i) => i.id);
    if (invIds.length) await db.delete(payments).where(inArray(payments.invoiceId, invIds));
    await db.delete(invoices).where(inArray(invoices.jobId, jobIds));
    await db.delete(scheduleEvents).where(inArray(scheduleEvents.jobId, jobIds));
    await db.delete(quotes).where(inArray(quotes.jobId, jobIds));
    await db.delete(jobs).where(inArray(jobs.id, jobIds));
  }
  await db.delete(quotes).where(inArray(quotes.leadId, leadIds));
  await db.delete(leads).where(inArray(leads.id, leadIds));
  // The pretend customers themselves, unless something real still points at them.
  for (const id of contactIds) {
    const [inUse] = await db.select({ id: leads.id }).from(leads).where(eq(leads.contactId, id)).limit(1);
    const [job] = await db.select({ id: jobs.id }).from(jobs).where(eq(jobs.contactId, id)).limit(1);
    const [inv] = await db.select({ id: invoices.id }).from(invoices).where(eq(invoices.contactId, id)).limit(1);
    if (!inUse && !job && !inv) await db.delete(contacts).where(and(eq(contacts.id, id), eq(contacts.businessId, b.id)));
  }
  return leadIds.length;
}

export async function testCustomerCount(businessId: string) {
  const [r] = await db.select({ n: count() }).from(schema.leads).where(and(eq(schema.leads.businessId, businessId), eq(schema.leads.isTest, true)));
  return r?.n ?? 0;
}
