"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { fieldWork, greetName } from "@/lib/field";
import { sendOnTheWay } from "@/lib/workflow";
import { sendBusinessSms, smsConversation } from "@/lib/sms";
import { emailConversation, sendBusinessEmail } from "@/lib/email";
import { toE164 } from "@/lib/twilio";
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
