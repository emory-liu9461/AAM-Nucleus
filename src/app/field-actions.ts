"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { fieldWork, greetName } from "@/lib/field";
import { sendOnTheWay } from "@/lib/workflow";
import { phoneSettings, sendBusinessSms, smsConversation } from "@/lib/sms";
import { emailConversation, sendBusinessEmail } from "@/lib/email";
import { appBase, startTwilioCall, toE164, twilioConfigured } from "@/lib/twilio";
import { headers } from "next/headers";
import { allow } from "@/lib/rate-limit";
import { requireSession } from "@/lib/session";
import { visualFor } from "@/lib/visuals";

/**
 * Text or email the customer from the field app, from the business number/address. The message is
 * filed under this job (its request), so the office sees it in Messages and on the lead.
 */
export async function fieldMessageCustomer(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user, job, lead, contact: c } = await fieldWork(id);
  const jobId = id;
  const via = String(form.get("via") ?? "sms");
  const body = String(form.get("body") ?? "").trim().slice(0, via === "sms" ? 1500 : 20000);
  if (!body) return { error: "Type a message first." };
  const leadId = lead?.id ?? null;
  if (via === "sms") {
    const phone = toE164(c.phone);
    if (!phone) return { error: "This customer has no valid phone number." };
    const conv = await smsConversation(b, phone, c, leadId);
    const r = await sendBusinessSms(b, phone, body, { conversationId: conv.id, contactId: c.id, author: "staff", sentById: user.id, leadId });
    await db.update(schema.chatConversations).set({ aiPaused: true }).where(eq(schema.chatConversations.id, conv.id));
    revalidatePath(`/field/${jobId}`);
    return "error" in r && r.error ? { error: r.error } : { ok: `Text sent from ${b.name}.` };
  }
  if (!c.email) return { error: "This customer has no email address." };
  const conv = await emailConversation(b, c.email.toLowerCase(), c, leadId);
  const r = await sendBusinessEmail(b, c.email, `${job?.name ?? lead?.title ?? "Your project"}: update from ${b.name}`, body, { conversationId: conv.id, contactId: c.id, author: "staff", sentById: user.id, leadId });
  await db.update(schema.chatConversations).set({ aiPaused: true }).where(eq(schema.chatConversations.id, conv.id));
  revalidatePath(`/field/${jobId}`);
  return "error" in r && r.error ? { error: r.error } : { ok: `Email sent from ${b.name}.` };
}

/**
 * "On my way" from the field app. For a job this is the customer workflow message (with the crew and
 * the project page link); for a site visit it's a short text from the business number.
 */
export async function fieldOnTheWay(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user, job, lead, contact: c } = await fieldWork(id);
  const eta = Number(form.get("eta"));
  const mins = Number.isFinite(eta) && eta > 0 && eta < 600 ? Math.round(eta) : null;
  if (job) {
    const r = await sendOnTheWay(b, job.id, mins, user.id);
    revalidatePath(`/field/${id}`);
    if (!("channels" in r)) return { error: (r as { error?: string }).error ?? "Not sent" };
    return r.channels.length ? { ok: "The customer was told you're on the way." } : { error: `Not sent: ${r.error ?? "no phone or email"}` };
  }
  const phone = toE164(c.phone);
  if (!phone) return { error: "This customer has no valid phone number." };
  const body = `Hi ${greetName(c)}, this is ${user.name.split(" ")[0]} from ${b.name}. I'm on my way for your site visit${mins ? `, see you in about ${mins} minutes` : ""}.`;
  const conv = await smsConversation(b, phone, c, lead?.id ?? null);
  const r = await sendBusinessSms(b, phone, body, { conversationId: conv.id, contactId: c.id, author: "staff", sentById: user.id, leadId: lead?.id ?? null });
  revalidatePath(`/field/${id}`);
  return "error" in r && r.error ? { error: r.error } : { ok: "The customer was texted that you're on the way." };
}

/** Show or hide an AI preview on the customer's quote. */
export async function setVisualOnQuote(id: string, on: boolean) {
  const s = await requireSession();
  const r = await visualFor(s, id);
  if (!r) return;
  await db.update(schema.workVisuals).set({ onQuote: on && Boolean(r.v.after) }).where(eq(schema.workVisuals.id, id));
  revalidatePath("/field", "layout");
  revalidatePath(`/b/${r.w.business.slug}`, "layout");
}

export async function deleteVisual(id: string) {
  const s = await requireSession();
  const r = await visualFor(s, id);
  if (!r) return;
  await db.delete(schema.workVisuals).where(eq(schema.workVisuals.id, id));
  revalidatePath("/field", "layout");
  revalidatePath(`/b/${r.w.business.slug}`, "layout");
}

/**
 * Call the customer from the main line: Twilio rings the worker's phone first, then connects the
 * customer, who sees the business number. The call is logged with the job's customer.
 */
export async function fieldCall(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user, contact: c } = await fieldWork(id);
  const to = toE164(c.phone);
  if (!to) return { error: "This customer has no valid phone number." };
  const mine = toE164(String(form.get("yourPhone") ?? ""));
  if (!mine) return { error: "Enter the phone you want to take the call on." };
  const from = phoneSettings(b).number;
  if (!from) return { error: "The business phone line isn't set up yet." };
  if (!twilioConfigured()) return { error: "The phone line isn't connected yet. Call from your own phone instead." };
  if (!(await allow(`field-call:${user.id}`, 20, 60))) return { error: "Too many calls in a row. Try again shortly." };
  const [row] = await db
    .insert(schema.calls)
    .values({ businessId: b.id, contactId: c.id, callSid: `pending-${crypto.randomUUID()}`, fromNumber: from, toNumber: to, status: "ringing", direction: "out", userId: user.id })
    .returning({ id: schema.calls.id });
  const base = appBase(await headers());
  try {
    const sid = await startTwilioCall(from, mine, `${base}/api/twilio/voice/bridge?c=${row.id}`, `${base}/api/twilio/voice/bridge-done?c=${row.id}`);
    if (sid) await db.update(schema.calls).set({ callSid: sid }).where(eq(schema.calls.id, row.id));
  } catch (e) {
    await db.delete(schema.calls).where(eq(schema.calls.id, row.id));
    return { error: e instanceof Error ? e.message : "Couldn't start the call." };
  }
  revalidatePath(`/field/${id}`);
  return { ok: "Calling your phone now. Answer it and you'll be connected to the customer from the main line." };
}
