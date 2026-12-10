import { and, desc, eq, gte, isNotNull } from "drizzle-orm";
import { db, schema } from "@/db";

/*
 * Which job/request a new message in a conversation is about: the one the team last messaged them about
 * in this conversation (last 60 days), otherwise the conversation's own request. So when you text Emory
 * about the painting job, Emory's reply is filed under the painting job too.
 */
export async function threadLead(conversationId: string | null | undefined): Promise<string | null> {
  if (!conversationId) return null;
  const since = new Date(Date.now() - 60 * 864e5);
  const [m] = await db
    .select({ leadId: schema.inboxMessages.leadId })
    .from(schema.inboxMessages)
    .where(and(eq(schema.inboxMessages.conversationId, conversationId), isNotNull(schema.inboxMessages.leadId), gte(schema.inboxMessages.createdAt, since)))
    .orderBy(desc(schema.inboxMessages.createdAt))
    .limit(1);
  if (m?.leadId) return m.leadId;
  const [c] = await db.select({ leadId: schema.chatConversations.leadId }).from(schema.chatConversations).where(eq(schema.chatConversations.id, conversationId));
  return c?.leadId ?? null;
}
