"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { setHandled } from "@/lib/messages";
import { messageContact, sendInboxReply } from "@/app/actions";
import type { FormState } from "@/app/auth-actions";

/** The business a conversation or call belongs to, if this person can see it. */
async function allowed(itemId: string) {
  const s = await requireSession();
  if (!/^[0-9a-f-]{36}$/.test(itemId)) return null;
  const [conv] = await db.select({ b: schema.chatConversations.businessId }).from(schema.chatConversations).where(eq(schema.chatConversations.id, itemId));
  const [call] = conv ? [] : await db.select({ b: schema.calls.businessId }).from(schema.calls).where(eq(schema.calls.id, itemId));
  const [lead] = conv || call ? [] : await db.select({ b: schema.leads.businessId }).from(schema.leads).where(eq(schema.leads.id, itemId));
  const bid = conv?.b ?? call?.b ?? lead?.b;
  return bid && s.businesses.some((b) => b.id === bid) ? s : null;
}

/** Mark something replied (e.g. you called back from your own phone) or not replied, for the whole team. */
export async function markReplied(itemId: string, replied: boolean) {
  const s = await allowed(itemId);
  if (!s) return;
  await setHandled(itemId, s.user.id, replied);
  revalidatePath("/", "layout");
}

/** Mark everything from one person replied / not replied at once. */
export async function markThreadReplied(itemIds: string[], replied: boolean) {
  for (const id of itemIds.slice(0, 200)) {
    const s = await allowed(id);
    if (s) await setHandled(id, s.user.id, replied);
  }
  revalidatePath("/", "layout");
}

/**
 * One reply box for a person. via = "conv:<business>:<conversation>" replies in that conversation
 * (text, WhatsApp, email, Facebook, Instagram), or "sms:<business>:<contact>" / "email:<business>:<contact>"
 * starts one. Each path checks the signed-in person can use that business.
 */
export async function replyToContact(leadId: string | null, state: FormState, form: FormData): Promise<FormState> {
  const [kind, slug, id] = String(form.get("via") ?? "").split(":");
  if (!slug || !/^[a-z0-9-]{1,64}$/.test(slug) || !/^[0-9a-f-]{36}$/.test(id ?? "")) return { error: "Choose how to send it." };
  if (kind === "conv") return sendInboxReply(slug, id, state, form);
  if (kind === "sms" || kind === "email") return messageContact(slug, id, leadId, kind, state, form);
  return { error: "Choose how to send it." };
}
