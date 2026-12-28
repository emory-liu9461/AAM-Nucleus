"use server";

import { and, asc, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { requireBusiness } from "@/lib/session";
import { aiWrite } from "@/lib/ai-write";
import { planSummary } from "@/lib/schedule-confirm";
import { moneyExact } from "@/lib/format";
import { revalidatePath } from "next/cache";

/** A suggested reply for this conversation that knows the customer's job: dates, quote, status. */
export async function suggestReply(slug: string, convId: string): Promise<{ text?: string; error?: string }> {
  const { business: b, user } = await requireBusiness(slug);
  const [conv] = await db.select().from(schema.chatConversations).where(and(eq(schema.chatConversations.id, convId), eq(schema.chatConversations.businessId, b.id)));
  if (!conv) return { error: "Conversation not found." };
  const msgs = (await db.select().from(schema.inboxMessages).where(eq(schema.inboxMessages.conversationId, conv.id)).orderBy(desc(schema.inboxMessages.createdAt)).limit(14)).reverse();
  if (!msgs.length) return { error: "No messages yet." };
  const facts: string[] = [];
  if (conv.contactId) {
    const [c] = await db.select().from(schema.contacts).where(eq(schema.contacts.id, conv.contactId));
    if (c) facts.push(`Customer: ${c.firstName} ${c.lastName}`.trim());
    const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.contactId, conv.contactId)).orderBy(desc(schema.jobs.createdAt)).limit(1);
    if (job) {
      const plan = planSummary(await db.select().from(schema.jobChecklistItems).where(eq(schema.jobChecklistItems.jobId, job.id)).orderBy(asc(schema.jobChecklistItems.position)));
      facts.push(`Their job: ${job.name}, status ${job.status.replace("_", " ")}${plan ? `, planned ${plan.dates}${plan.hours ? ` ${plan.hours}` : ""}` : ""}${job.scheduleConfirmedAt ? " (they confirmed the schedule)" : job.scheduleSentAt ? " (schedule sent, not confirmed yet)" : ""}.`);
      if (job.prepGuide?.length) facts.push(`Before we arrive: ${job.prepGuide.join("; ")}`);
    }
    const [q] = await db.select().from(schema.quotes).where(eq(schema.quotes.contactId, conv.contactId)).orderBy(desc(schema.quotes.createdAt)).limit(1);
    if (q) facts.push(`Latest quote: ${q.number} "${q.title}", ${moneyExact(q.total)}, ${q.status}.`);
  }
  const thread = msgs.map((m) => `${m.direction === "in" ? "Customer" : "Us"}: ${m.body.slice(0, 600)}`).join("\n");
  const text = await aiWrite(
    `You draft replies for ${b.name}, a ${b.trade} business, for ${user.name} to check and send. Reply to the customer's latest message: friendly, short (${conv.channel === "email" ? "under 120 words" : "under 300 characters, plain text, no emoji"}), specific. ` +
      "Use only the facts given; never invent prices, dates or promises. If you don't know something, say you'll check and get back to them. No signature. Reply with the message text only.",
    `${facts.join("\n") || "No job on file."}\n\nConversation:\n${thread}`,
    { maxTokens: 300 },
  ).catch(() => null);
  if (!text?.trim()) return { error: "Couldn't write a suggestion right now (is the AI set up?)." };
  return { text: text.trim().replace(/^"|"$/g, "") };
}

/** Edit the saved replies (Inbox → Settings). One per line: "Label | message". */
export async function saveQuickReplies(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const list = String(form.get("replies") ?? "").split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 20).map((l) => {
    const i = l.indexOf("|");
    return i > 0 ? { label: l.slice(0, i).trim().slice(0, 30), text: l.slice(i + 1).trim().slice(0, 600) } : { label: l.slice(0, 24), text: l.slice(0, 600) };
  }).filter((r) => r.text);
  await db.update(schema.businesses).set({ flowSettings: { ...(b.flowSettings ?? {}), quickReplies: list } }).where(eq(schema.businesses.id, b.id));
  revalidatePath(`/b/${slug}/inbox`, "layout");
  return { ok: list.length ? `Saved ${list.length} replies.` : "Back to the standard replies." };
}
