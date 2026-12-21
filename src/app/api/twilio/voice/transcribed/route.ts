import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { readTwilioWebhook } from "@/lib/twilio";
import { readLater } from "@/lib/intake-scope";

/** Twilio's voicemail transcription: saved on the call, then read into the request's job description. */
export async function POST(req: Request) {
  const hook = await readTwilioWebhook(req);
  if (!hook.ok) return new Response("Invalid signature", { status: 403 });
  const { CallSid = "", TranscriptionText = "", TranscriptionStatus = "" } = hook.params;
  const text = TranscriptionText.trim().slice(0, 4000);
  if (TranscriptionStatus !== "completed" || !text || !CallSid) return new Response(null, { status: 204 });
  const [call] = await db.update(schema.calls).set({ transcript: text }).where(eq(schema.calls.callSid, CallSid)).returning();
  if (call?.contactId) {
    const [b] = await db.select().from(schema.businesses).where(eq(schema.businesses.id, call.businessId));
    // The voicemail belongs to the caller's most recent open request.
    const [lead] = await db.select({ id: schema.leads.id }).from(schema.leads).where(eq(schema.leads.contactId, call.contactId)).orderBy(desc(schema.leads.createdAt)).limit(1);
    if (b && lead) readLater(b, lead.id);
  }
  return new Response(null, { status: 204 });
}
