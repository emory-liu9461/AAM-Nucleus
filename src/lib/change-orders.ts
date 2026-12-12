import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, ChangeOrder, Contact, Job, User } from "@/db/schema";
import { moneyExact } from "./format";
import { notify } from "./alerts";
import { phoneSettings, sendBusinessSms, smsConversation } from "./sms";
import { emailConversation, emailSettings, postmarkConfigured, sendBusinessEmail } from "./email";
import { toE164, twilioConfigured } from "./twilio";
import { greetingName } from "./names";
import { syncJobPaid } from "./job-paid";

const { changeOrders, jobs, quotes, teamMessages } = schema;

/**
 * Who may price a change order and send it to the customer: the back office (owners, and managers or
 * staff given "Can send quotes and change orders"). Crew send requests to the office instead.
 */
export const canSendChangeOrders = (u: Pick<User, "role" | "canSendQuotes">) => u.role !== "crew" && (u.role === "owner" || u.canSendQuotes);

/** Price with the business's sales tax on top (a credit gets negative tax). */
export function priceWithTax(subtotal: number, b: Pick<Business, "taxRate" | "taxLabel">) {
  const rate = Number(b.taxRate ?? 0);
  const taxAmount = rate > 0 ? Math.round((subtotal * rate) / 100) : 0;
  return { subtotal, taxAmount, taxLabel: rate > 0 ? `${b.taxLabel || "Tax"} ${rate}%` : null, amount: subtotal + taxAmount };
}

export async function nextChangeOrderNumber(job: Pick<Job, "id" | "number" | "businessId">) {
  const [{ n }] = await db.select({ n: sql<number>`count(*)` }).from(changeOrders).where(eq(changeOrders.jobId, job.id));
  return `${job.number ?? "JOB"}-CO${Number(n) + 1}`;
}

export const changeOrdersForJob = (jobId: string) => db.select().from(changeOrders).where(eq(changeOrders.jobId, jobId)).orderBy(asc(changeOrders.createdAt));

/** The accepted quote's total plus approved change orders (incl. tax), for "revised total" lines. */
export async function revisedTotal(jobId: string) {
  // The latest accepted quote: a price change replaces the original.
  const [q] = await db.select({ total: quotes.total }).from(quotes).where(and(eq(quotes.jobId, jobId), eq(quotes.status, "accepted"))).orderBy(desc(quotes.acceptedAt)).limit(1);
  const cos = await db.select({ amount: changeOrders.amount }).from(changeOrders).where(and(eq(changeOrders.jobId, jobId), eq(changeOrders.status, "accepted")));
  const extra = cos.reduce((s, c) => s + c.amount, 0);
  return { quoteTotal: q?.total ?? null, changes: extra, total: q ? q.total + extra : null };
}

/** A note from Nucleus in the job's team chat, so the crew and office see what happened. */
export async function changeOrderNote(job: Pick<Job, "id" | "businessId" | "leadId">, body: string) {
  await db.insert(teamMessages).values({ businessId: job.businessId, jobId: job.id, leadId: job.leadId, system: true, body }).catch((e) => console.error("change order note:", e));
}

/** Text and/or email the customer the link to review and approve it. */
export async function sendChangeOrder(b: Business, co: ChangeOrder, job: Job, c: Contact, user: User, link: string, via: { sms: boolean; email: boolean }) {
  const price = co.subtotal < 0 ? `a credit of ${moneyExact(-co.amount)}` : `${moneyExact(co.amount)}${co.taxAmount ? " incl. tax" : ""}`;
  const text = `Hi ${greetingName(c)}, here's the updated price from ${b.name} for the change you asked for, "${co.title}": ${price}. Review and approve it here: ${link}`;
  const used: string[] = [];
  const problems: string[] = [];
  const phone = toE164(c.phone);
  if (via.sms && phone && !c.smsOptOut && phoneSettings(b).number && twilioConfigured()) {
    const conv = await smsConversation(b, phone, c, job.leadId);
    const r = await sendBusinessSms(b, phone, text, { conversationId: conv.id, contactId: c.id, author: "staff", sentById: user.id, leadId: job.leadId });
    if ("error" in r && r.error) problems.push(r.error);
    else used.push("text");
  }
  if (via.email && c.email && emailSettings(b).fromAddress && postmarkConfigured()) {
    const conv = await emailConversation(b, c.email.toLowerCase(), c, job.leadId);
    const r = await sendBusinessEmail(b, c.email, `Change order ${co.number} from ${b.name}`, text, { conversationId: conv.id, contactId: c.id, author: "staff", sentById: user.id, leadId: job.leadId });
    if ("error" in r && r.error) problems.push(r.error);
    else used.push("email");
  }
  return { used, problems };
}

export async function markChangeOrderSent(co: ChangeOrder, userId: string) {
  if (co.status !== "proposed") return;
  await db.update(changeOrders).set({ status: "sent", sentAt: new Date(), sentById: userId }).where(eq(changeOrders.id, co.id));
}

/** The customer approved it (typed their name): the job's contract value goes up by the change. */
export async function acceptChangeOrder(b: Business, co: ChangeOrder, signedName: string) {
  const [done] = await db
    .update(changeOrders)
    .set({ status: "accepted", signedName, decidedAt: new Date() })
    .where(and(eq(changeOrders.id, co.id), eq(changeOrders.status, "sent")))
    .returning();
  if (!done) return;
  const [job] = await db.update(jobs).set({ contractValue: sql`${jobs.contractValue} + ${co.subtotal}` }).where(eq(jobs.id, co.jobId)).returning();
  if (job) await syncJobPaid(job.id); // more to bill: no longer fully paid
  if (job) await changeOrderNote(job, `Change order ${co.number} ("${co.title}", ${moneyExact(co.amount)}) was approved by the customer (signed "${signedName}").`);
  await notify(b, "payment", { title: `Change order approved: ${co.number}`, detail: `"${co.title}" ${moneyExact(co.amount)}, signed by ${signedName}. Add it to the next invoice.`, path: `/b/${b.slug}/invoices` }).catch(() => {});
}

export async function declineChangeOrder(b: Business, co: ChangeOrder, reason: string) {
  const [done] = await db.update(changeOrders).set({ status: "declined", declineReason: reason || null, decidedAt: new Date() }).where(and(eq(changeOrders.id, co.id), eq(changeOrders.status, "sent"))).returning();
  if (!done) return;
  const [job] = await db.select().from(jobs).where(eq(jobs.id, co.jobId));
  if (job) await changeOrderNote(job, `Change order ${co.number} ("${co.title}") was declined by the customer${reason ? `: "${reason}"` : "."}`);
  await notify(b, "needsReply", { title: `Change order declined: ${co.number}`, detail: reason ? `Reason: ${reason}` : `"${co.title}" was declined.`, path: `/b/${b.slug}/jobs` }).catch(() => {});
}

/** Approved change orders on a job that aren't on an invoice yet. */
export const uninvoicedChangeOrders = (jobIds: string[]) =>
  jobIds.length
    ? db.select().from(changeOrders).where(and(inArray(changeOrders.jobId, jobIds), eq(changeOrders.status, "accepted"), sql`${changeOrders.invoiceId} is null`)).orderBy(asc(changeOrders.createdAt))
    : Promise.resolve([] as ChangeOrder[]);
