import { and, desc, eq, gte, inArray, isNotNull, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, User } from "@/db/schema";
import { phoneSettings } from "./sms";
import { allow } from "./rate-limit";
import { crewWork } from "./field";
import { sendTwilioSms, toE164, twilioConfigured } from "./twilio";

const { scheduleEvents, eventStaff, staffMembers, inboxMessages, teamReads, jobs } = schema;

/**
 * A customer replied about a request/job: text a heads-up to the crew on its visits from yesterday
 * on (not past work), so whoever is on site can answer from the field app on the main line.
 */
export async function alertFieldCrew(b: Business, leadId: string | null, who: string, body: string) {
  // Off unless the owner turned it on: each heads-up is a billed text.
  if (!leadId || !twilioConfigured() || !phoneSettings(b).crewReplyTexts) return;
  const from = phoneSettings(b).number;
  if (!from) return;
  // At most one heads-up per job every 30 minutes, however many texts the customer sends.
  if (!(await allow(`crew-reply:${leadId}`, 1, 30))) return;
  const crew = await db
    .selectDistinct({ phone: staffMembers.phone, number: sql<string | null>`(select number from leads where id = ${leadId})` })
    .from(scheduleEvents)
    .innerJoin(eventStaff, eq(eventStaff.eventId, scheduleEvents.id))
    .innerJoin(staffMembers, eq(staffMembers.id, eventStaff.staffId))
    .where(
      and(
        eq(scheduleEvents.businessId, b.id),
        or(eq(scheduleEvents.leadId, leadId), inArray(scheduleEvents.jobId, db.select({ id: jobs.id }).from(jobs).where(eq(jobs.leadId, leadId)))),
        gte(scheduleEvents.endsAt, new Date(Date.now() - 864e5)),
        eq(staffMembers.active, true),
        isNotNull(staffMembers.phone),
      ),
    );
  const base = process.env.APP_URL?.replace(/\/$/, "") ?? "";
  for (const c of crew) {
    const to = toE164(c.phone);
    if (!to || to === from) continue;
    // Kept to one text segment (160 characters): who, which job, and the link. The message itself is in the app.
    const link = base ? ` ${base}/field/${leadId}` : "";
    const head = `${who.slice(0, 30)} replied${c.number ? ` on ${c.number}` : ""}. Reply on the main line:`;
    await sendTwilioSms(from, to, (head + link).slice(0, 160), { automated: true }).catch((e) => console.error("crew alert failed", e));
  }
}

/** Requests the person is on where the customer's latest message is newer than our last reply and their last look. */
export async function customerWaiting(user: User, businesses: Business[]): Promise<Set<string>> {
  const { leadIds } = await crewWork(user, businesses);
  if (!leadIds.length) return new Set();
  const rows = await db
    .select({ leadId: inboxMessages.leadId, direction: inboxMessages.direction, at: inboxMessages.createdAt })
    .from(inboxMessages)
    .where(and(inArray(inboxMessages.leadId, leadIds), gte(inboxMessages.createdAt, new Date(Date.now() - 30 * 864e5))))
    .orderBy(desc(inboxMessages.createdAt));
  const reads = await db.select().from(teamReads).where(and(eq(teamReads.userId, user.id), inArray(teamReads.thread, leadIds.map((l) => `cust:${l}`))));
  const readAt = new Map(reads.map((r) => [r.thread.slice(5), r.readAt.getTime()]));
  const lastIn = new Map<string, number>();
  const lastOut = new Map<string, number>();
  for (const r of rows) {
    const m = r.direction === "in" ? lastIn : lastOut;
    if (r.leadId && !m.has(r.leadId)) m.set(r.leadId, r.at.getTime());
  }
  const out = new Set<string>();
  for (const [id, t] of lastIn) if (t > Math.max(lastOut.get(id) ?? 0, readAt.get(id) ?? 0)) out.add(id);
  return out;
}
