import { readLater } from "./intake-scope";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, ChatConversation, Contact } from "@/db/schema";
import { MetaError, metaProfile, metaSettings, sendMetaMessage } from "@/lib/meta";
import { alertedRecently, leadForContact, smsConversation } from "@/lib/sms";
import { assistantConfigured, chatTurn } from "@/lib/assistant";
import { notify } from "@/lib/alerts";
import { threadLead } from "@/lib/thread-lead";

/* Facebook Messenger and Instagram direct messages: in from the webhook, out from Messages/Inbox. */

const { businesses, contacts, chatConversations, inboxMessages } = schema;
export type MetaChannel = "messenger" | "instagram";

/** The business whose Page (Messenger) or Instagram account received the message, with messages turned on. */
export async function businessForMeta(channel: MetaChannel, accountId: string) {
  const field = channel === "messenger" ? "pageId" : "igUserId";
  const [b] = await db
    .select()
    .from(businesses)
    .where(and(sql`${businesses.metaSettings}->>${field} = ${accountId}`, sql`(${businesses.metaSettings}->>'messages')::boolean is true`, eq(businesses.archived, false)));
  return b ?? null;
}

/** The person behind a Messenger/Instagram id: the contact from an earlier conversation, or a new one. */
async function contactFor(b: Business, channel: MetaChannel, senderId: string): Promise<Contact> {
  const [prev] = await db
    .select({ c: contacts })
    .from(chatConversations)
    .innerJoin(contacts, eq(contacts.id, chatConversations.contactId))
    .where(and(eq(chatConversations.businessId, b.id), eq(chatConversations.channel, channel), eq(chatConversations.address, senderId)))
    .orderBy(desc(chatConversations.updatedAt))
    .limit(1);
  if (prev) return prev.c;
  const p = await metaProfile(b, channel, senderId);
  const [c] = await db
    .insert(contacts)
    .values({ businessId: b.id, firstName: p.first || (channel === "messenger" ? "Facebook" : "Instagram"), lastName: p.first ? p.last : "user", source: channel === "messenger" ? "facebook" : "instagram", notes: p.username ? `Instagram @${p.username}` : null })
    .returning();
  return c;
}

export async function handleMetaMessage(b: Business, channel: MetaChannel, senderId: string, text: string, mid: string | null) {
  // Facebook can deliver the same message twice.
  if (mid) {
    const [dup] = await db.select({ id: inboxMessages.id }).from(inboxMessages).where(and(eq(inboxMessages.businessId, b.id), eq(inboxMessages.externalId, mid))).limit(1);
    if (dup) return { replied: false, reason: "duplicate" };
  }
  const ms = metaSettings(b);
  const contact = await contactFor(b, channel, senderId);
  const lead = await leadForContact(b, contact, channel === "messenger" ? "Facebook message" : "Instagram message");
  const conv = await smsConversation(b, senderId, contact, lead.id, channel);
  await db.insert(inboxMessages).values({
    channel, businessId: b.id, conversationId: conv.id, contactId: contact.id, direction: "in", author: "customer",
    body: text.slice(0, 2000), fromAddr: senderId, toAddr: (channel === "messenger" ? ms.pageId : ms.igUserId) ?? "", externalId: mid, status: "received",
    leadId: await threadLead(conv.id),
  });
  await db.update(chatConversations).set({ updatedAt: new Date() }).where(eq(chatConversations.id, conv.id));
  readLater(b, lead.id);

  const who = `${contact.firstName} ${contact.lastName}`.trim();
  const where = channel === "messenger" ? "Facebook message" : "Instagram message";
  const aiOff = !ms.aiReplies || conv.aiPaused || !assistantConfigured();
  if (lead.created) {
    await notify(b, "newLead", { title: `New ${where} from ${who}`, detail: `"${text.slice(0, 120)}"${aiOff ? "" : " · the AI is replying"}`, path: `/messages/open/${conv.id}` });
  } else if (aiOff && !(await alertedRecently(conv.id))) {
    await notify(b, "needsReply", { title: `${where} from ${who} needs a reply`, detail: `"${text.slice(0, 120)}"`, path: `/messages/open/${conv.id}` });
  }
  if (aiOff) return { replied: false, reason: "ai-off" };

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${conv.id}))`);
    const [fresh] = await db.select().from(chatConversations).where(eq(chatConversations.id, conv.id));
    if (!fresh || fresh.aiPaused) return { replied: false, reason: "ai-off" };
    if (fresh.userTurns >= 40) return { replied: false, reason: "limit" };
    const turn = await chatTurn(b, fresh, text, `${channel}:${senderId}`);
    if (!turn.reply) return { replied: false, reason: "no-reply" };
    const sent = await sendMetaReply(b, fresh, turn.reply, { author: "assistant" });
    return { replied: !("error" in sent), reason: "ai" };
  });
}

/** Send a Messenger/Instagram reply in a conversation and log it. */
export async function sendMetaReply(b: Business, conv: ChatConversation, body: string, opts: { author: "staff" | "assistant"; sentById?: string | null; leadId?: string | null }) {
  const ms = metaSettings(b);
  try {
    const id = await sendMetaMessage(b, conv.address!, body);
    const [m] = await db.insert(inboxMessages).values({
      channel: conv.channel as MetaChannel, businessId: b.id, conversationId: conv.id, contactId: conv.contactId, direction: "out", author: opts.author,
      body, fromAddr: (conv.channel === "messenger" ? ms.pageId : ms.igUserId) ?? "", toAddr: conv.address!, externalId: id, status: "sent", sentById: opts.sentById ?? null,
      leadId: opts.leadId ?? (await threadLead(conv.id)),
    }).returning();
    await db.update(chatConversations).set({ updatedAt: new Date() }).where(eq(chatConversations.id, conv.id));
    return { message: m };
  } catch (e) {
    return { error: e instanceof MetaError || e instanceof Error ? e.message : "Couldn't send the message." };
  }
}
