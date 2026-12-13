import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, Job, JobCloseout, User } from "@/db/schema";
import { jobPayment, syncJobPaid } from "./job-paid";
import { cancelCrewInvites } from "./staff";
import { postTeamNote } from "./team-chat";
import { moneyExact } from "./format";
import { toE164 } from "./twilio";
import { sendBusinessSms, smsConversation } from "./sms";
import { emailConversation, sendBusinessEmail } from "./email";
import { greetingName } from "./names";

/*
 * Closing out a job the customer cancelled part way: after accepting the quote, after the schedule was
 * set, or during the work. What's been collected is kept as earned; anything more has to be agreed.
 *   - the crew's bookings still to come are cancelled (with calendar cancellations); past ones stay for costing
 *   - unpaid bills can be voided, since the balance is settled by agreement instead
 *   - the job is Cancelled, with a close-out record (who, when, why, the money) and a note in the team chat
 *   - the balance: to be agreed, agreed at nothing more, or agreed at an amount (billed on a new invoice)
 */

export const CLOSEOUT_DISCLOSURE =
  "Any amounts collected to date are treated as earned and are not refunded. Any remaining unsettled balance has to be agreed with the customer before it's billed or written off.";

const { jobs, invoices, payments, scheduleEvents } = schema;

/** Where a job is when it's cancelled, in the customer's terms. */
export function closeoutPhase(job: Pick<Job, "status" | "scheduleConfirmedAt" | "checklistApprovedAt">) {
  if (job.status === "in_progress") return "Work started";
  if (job.scheduleConfirmedAt) return "Schedule confirmed";
  if (job.checklistApprovedAt) return "Schedule set";
  return "Quote accepted";
}

/** The money on a job at close-out (cents). */
export async function closeoutFigures(job: Pick<Job, "id" | "contractValue">) {
  const p = await jobPayment(job);
  const accepted = await db.select({ s: sql<number>`coalesce(sum(${schema.changeOrders.subtotal}),0)::int` }).from(schema.changeOrders).where(and(eq(schema.changeOrders.jobId, job.id), eq(schema.changeOrders.status, "accepted")));
  const contract = job.contractValue + Number(accepted[0]?.s ?? 0);
  // Bills with nothing paid on them, which the close-out can void.
  const unpaid = await db
    .select({ id: invoices.id, number: invoices.number, amount: invoices.amount })
    .from(invoices)
    .where(and(eq(invoices.jobId, job.id), inArray(invoices.status, ["draft", "sent"]), sql`not exists (select 1 from ${payments} p where p.invoice_id = ${invoices.id})`));
  return { contract, billed: p.billed, collected: p.paid, waiting: p.waiting, owing: p.owing, unpaid };
}

const cents = (v: FormDataEntryValue | null) => {
  const n = Number(String(v ?? "").replace(/[$,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};

/** A bill for the agreed balance, due on receipt (tax added like any invoice). */
async function billAgreed(b: Business, job: Job, amount: number, userId: string) {
  const [{ count }] = await db.select({ count: sql<number>`count(*)` }).from(invoices).where(eq(invoices.businessId, b.id));
  const prefix = b.slug.split("-").map((p) => p[0]).join("").toUpperCase().slice(0, 3);
  const rate = Number(b.taxRate ?? 0);
  const tax = rate > 0 ? Math.round((amount * rate) / 100) : 0;
  const today = new Date().toISOString().slice(0, 10);
  const [inv] = await db
    .insert(invoices)
    .values({
      businessId: b.id, contactId: job.contactId, jobId: job.id, number: `${prefix}-${2000 + Number(count)}`,
      description: "Agreed balance on cancellation",
      subtotal: amount, taxAmount: tax, taxLabel: rate > 0 ? `${b.taxLabel || "Tax"} ${rate}%` : null, amount: amount + tax,
      status: "sent", issuedAt: today, dueAt: today, createdById: userId,
    })
    .returning({ id: invoices.id, number: invoices.number, amount: invoices.amount, payToken: invoices.payToken });
  return inv;
}

/** Text or email the customer (whichever we have), filed under the job's request. */
async function tellCustomer(b: Business, job: Job, body: string, userId: string) {
  const [c] = await db.select().from(schema.contacts).where(eq(schema.contacts.id, job.contactId));
  if (!c) return undefined;
  const phone = toE164(c.phone);
  if (phone && !c.smsOptOut) {
    const conv = await smsConversation(b, phone, c, job.leadId);
    const r = await sendBusinessSms(b, phone, body, { conversationId: conv.id, contactId: c.id, author: "staff", sentById: userId, leadId: job.leadId });
    if (!("error" in r && r.error)) return "text";
  }
  if (c.email) {
    const conv = await emailConversation(b, c.email.toLowerCase(), c, job.leadId);
    const r = await sendBusinessEmail(b, c.email, `${job.name.split(" – ")[0]}: project closed`, body, { conversationId: conv.id, contactId: c.id, author: "staff", sentById: userId, leadId: job.leadId });
    if (!("error" in r && r.error)) return "email";
  }
  return undefined;
}

function customerMessage(b: Business, job: Job, firstName: string, co: JobCloseout, invoiceLink: string | null) {
  const what = job.name.split(" – ")[0];
  const balance =
    co.balance === "to_agree" ? "We'll be in touch to agree any remaining balance." :
    !co.agreedAmount ? "As agreed, nothing more is owed." :
    `As agreed, the remaining balance is ${moneyExact(co.agreedAmount)} plus tax${invoiceLink ? `: ${invoiceLink}` : "."}`;
  return `Hi ${firstName}, as discussed, ${b.name} has closed out your project "${what}". ${co.collected > 0 ? `Payments received to date (${moneyExact(co.collected)}) are kept for the work and costs so far. ` : ""}${balance} Thank you.`;
}

/** Close out a job the customer cancelled. */
export async function closeOutJob(b: Business, job: Job, user: Pick<User, "id" | "name">, form: FormData, base: string) {
  const reason = String(form.get("reason") ?? "").trim().slice(0, 1000);
  if (reason.length < 3) return { error: "Say why the job is being closed out (e.g. the customer cancelled after the schedule was set)." };
  if (form.get("ack") !== "on") return { error: "Tick that you've read how the money is handled." };
  const settle = String(form.get("settle") ?? "to_agree");
  const agreed = settle === "none" ? 0 : settle === "amount" ? cents(form.get("agreedAmount")) : null;
  if (settle === "amount" && !agreed) return { error: "Enter the agreed balance, or pick another option." };
  const f = await closeoutFigures(job);

  // Bookings still to come: cancelled, with calendar cancellations; past ones stay for job costing.
  const ahead = await db.select({ id: scheduleEvents.id }).from(scheduleEvents).where(and(eq(scheduleEvents.jobId, job.id), gt(scheduleEvents.endsAt, new Date())));
  for (const e of ahead) await cancelCrewInvites(b, e.id).catch((err) => console.error("cancel invite:", err));
  if (ahead.length) await db.delete(scheduleEvents).where(inArray(scheduleEvents.id, ahead.map((e) => e.id)));

  // Unpaid bills: voided when asked, since the balance is agreed instead.
  const voided = form.get("voidUnpaid") === "on" ? f.unpaid : [];
  if (voided.length) {
    await db.update(invoices).set({ status: "void" }).where(inArray(invoices.id, voided.map((v) => v.id)));
    await db.update(schema.changeOrders).set({ invoiceId: null }).where(inArray(schema.changeOrders.invoiceId, voided.map((v) => v.id)));
  }

  const co: JobCloseout = {
    at: new Date().toISOString(), byId: user.id, byName: user.name, reason, phase: closeoutPhase(job),
    collected: f.collected, waiting: f.waiting, voided: voided.map((v) => v.number),
    balance: agreed == null ? "to_agree" : "agreed",
    ...(agreed != null ? { agreedAmount: agreed, agreedAt: new Date().toISOString() } : {}),
  };
  let link: string | null = null;
  if (agreed) {
    const inv = await billAgreed(b, job, agreed, user.id);
    co.agreedInvoiceId = inv.id;
    link = inv.payToken ? `${base}/pay/${inv.payToken}` : null;
  }
  if (form.get("tell") === "on") {
    const [c] = await db.select({ firstName: schema.contacts.firstName }).from(schema.contacts).where(eq(schema.contacts.id, job.contactId));
    co.told = await tellCustomer(b, job, customerMessage(b, job, greetingName({ firstName: c?.firstName ?? "" }), co, link), user.id);
  }
  await db.update(jobs).set({ status: "cancelled", closeout: co }).where(eq(jobs.id, job.id));
  await syncJobPaid(job.id);
  await postTeamNote(b.id, { jobId: job.id, leadId: null }, `🛑 ${user.name} closed out this job: the customer cancelled (${co.phase.toLowerCase()}). ${reason}${ahead.length ? ` ${ahead.length} upcoming booking${ahead.length === 1 ? " was" : "s were"} cancelled.` : ""}`);
  return { ok: "Job closed out." };
}

/** Record the balance agreed with the customer after a close-out (billed if there's anything to pay). */
export async function agreeCloseoutBalance(b: Business, job: Job, user: Pick<User, "id" | "name">, form: FormData, base: string) {
  if (!job.closeout || job.closeout.balance !== "to_agree") return { error: "There's no balance waiting to be agreed." };
  const amount = cents(form.get("agreedAmount"));
  if (amount == null) return { error: "Enter the agreed amount (0 if nothing more is owed)." };
  const note = String(form.get("note") ?? "").trim().slice(0, 500) || undefined;
  const co: JobCloseout = { ...job.closeout, balance: "agreed", agreedAmount: amount, agreedAt: new Date().toISOString(), agreedNote: note };
  let link: string | null = null;
  if (amount > 0) {
    const inv = await billAgreed(b, job, amount, user.id);
    co.agreedInvoiceId = inv.id;
    link = inv.payToken ? `${base}/pay/${inv.payToken}` : null;
  }
  if (form.get("tell") === "on") {
    const [c] = await db.select({ firstName: schema.contacts.firstName }).from(schema.contacts).where(eq(schema.contacts.id, job.contactId));
    co.told = (await tellCustomer(b, job, customerMessage(b, job, greetingName({ firstName: c?.firstName ?? "" }), co, link), user.id)) ?? co.told;
  }
  await db.update(jobs).set({ closeout: co }).where(eq(jobs.id, job.id));
  await syncJobPaid(job.id);
  await postTeamNote(b.id, { jobId: job.id, leadId: null }, `${user.name} recorded the agreed balance on the cancelled job: ${amount ? `${moneyExact(amount)} plus tax, billed` : "nothing more owed"}.${note ? ` ${note}` : ""}`);
  return { ok: amount ? "Agreed balance billed." : "Recorded: nothing more owed." };
}

