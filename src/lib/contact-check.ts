import { randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, Contact, ContactCheck } from "@/db/schema";
import { notify } from "./alerts";
import { sendBusinessEmail } from "./email";
import { phoneSettings, sendBusinessSms, smsConversation } from "./sms";
import { OPT_OUT, toE164, twilioConfigured } from "./twilio";

/*
 * Anti-prank check for website requests (form and chat). Anyone can type someone else's phone
 * number or address, so the person at that number is asked once: "Reply YES to confirm, or NO if
 * this wasn't you". The text names the address and any booked visit, so one YES confirms the
 * number, the address and the visit. With no phone (or no Twilio), the same check goes by email
 * as a confirm link. Requests that came in by text or call are already proven and skip this.
 */

const { leads, contacts } = schema;

export const confirmEnabled = (b: Pick<Business, "phoneSettings">) => b.phoneSettings?.confirmLeads !== false;

const YES = /^\s*(yes|y|yep|yeah|yup|ya|confirm(ed)?|correct|that'?s me|it'?s me|ok(ay)?|sure|si|oui)\b/i;
const NO = /^\s*(no|n|nope|nah|not me|wasn'?t me|wrong (number|person)|who('?s| is) this|who are you|i didn'?t|didn'?t (ask|request)|never (asked|requested))\b/i;

const appUrl = () => process.env.APP_URL?.replace(/\/$/, "") ?? "";
const where = (lead: { intake: { address?: string; city?: string } | null }, c: Contact) => {
  const a = lead.intake?.address?.trim() || c.address?.trim() || "";
  const city = lead.intake?.city?.trim() || c.city?.trim() || "";
  return [a, a && city && !a.toLowerCase().includes(city.toLowerCase()) ? city : ""].filter(Boolean).join(", ");
};

async function save(leadId: string, check: ContactCheck) {
  await db.update(leads).set({ contactCheck: check }).where(eq(leads.id, leadId));
}

/**
 * Ask the customer to confirm a new website request is theirs. Once per request; a customer who
 * already confirmed an earlier request isn't asked again. Never throws.
 */
export async function requestContactCheck(b: Business, leadId: string | null | undefined, opts: { visit?: string } = {}) {
  if (!leadId || !confirmEnabled(b)) return null;
  try {
    const [row] = await db.select({ lead: leads, c: contacts }).from(leads).innerJoin(contacts, eq(contacts.id, leads.contactId)).where(and(eq(leads.id, leadId), eq(leads.businessId, b.id)));
    if (!row) return null;
    const { lead, c } = row;
    if (lead.contactCheck && lead.contactCheck.status !== "unsent") return lead.contactCheck;

    // Already confirmed on an earlier request: same person, same number or email.
    const [earlier] = await db
      .select({ check: leads.contactCheck })
      .from(leads)
      .where(and(eq(leads.contactId, c.id), sql`${leads.contactCheck}->>'status' = 'confirmed'`, sql`${leads.id} <> ${lead.id}`))
      .limit(1);
    if (earlier?.check) {
      const check: ContactCheck = { status: "confirmed", via: earlier.check.via, to: earlier.check.to, at: earlier.check.at, note: "Confirmed on an earlier request" };
      await save(lead.id, check);
      return check;
    }

    const first = c.firstName && !/^[+(\d]/.test(c.firstName) ? c.firstName : "there";
    const place = where(lead, c);
    const phone = toE164(c.phone);
    const p = phoneSettings(b);
    let note = "";

    if (phone && p.number && twilioConfigured() && !c.smsOptOut) {
      const text =
        `Hi ${first}, this is ${b.name.replace(/\.+$/, "")}. We got a request from you for a quote${place ? ` at ${place}` : ""}` +
        `${opts.visit ? `, with a site visit ${opts.visit}` : ""}. Reply YES to confirm, or NO if this wasn't you.`;
      const conv = await smsConversation(b, phone, c, lead.id);
      const sent = await sendBusinessSms(b, phone, text, { conversationId: conv.id, contactId: c.id, author: "system", leadId: lead.id });
      if (!("error" in sent && sent.error)) {
        // So the AI knows what a later reply is about.
        await db
          .update(schema.chatConversations)
          .set({ messages: sql`${schema.chatConversations.messages} || ${JSON.stringify([{ role: "user", content: "[The customer asked for a quote on the website. This automatic text asked them to confirm it was them:]" }, { role: "assistant", content: text }])}::jsonb` })
          .where(eq(schema.chatConversations.id, conv.id));
        const check: ContactCheck = { status: "pending", via: "text", to: phone, sentAt: new Date().toISOString() };
        await save(lead.id, check);
        return check;
      }
      note = `The text to ${phone} failed: ${sent.error}`;
    } else if (phone && c.smsOptOut) note = "This number has opted out of texts";
    else if (phone && !p.number) note = "No Twilio number to text from";

    if (c.email && appUrl()) {
      const token = randomBytes(18).toString("base64url");
      const link = `${appUrl()}/confirm/${token}`;
      const body =
        `Hi ${first},\n\nWe got a request from you for a quote${place ? ` at ${place}` : ""}${opts.visit ? `, with a site visit ${opts.visit}` : ""}.\n\n` +
        `Please confirm it was you:\n${link}\n\nIf you didn't ask us for anything, open the link and choose "This wasn't me", or just ignore this email.`;
      const sent = await sendBusinessEmail(b, c.email, `Please confirm your request to ${b.name}`, body, { contactId: c.id, author: "system", automated: true, leadId: lead.id });
      if (!("error" in sent && sent.error)) {
        const check: ContactCheck = { status: "pending", via: "email", to: c.email, sentAt: new Date().toISOString(), token };
        await save(lead.id, check);
        return check;
      }
      note = [note, `Email failed: ${sent.error}`].filter(Boolean).join(". ");
    }
    const check: ContactCheck = { status: "unsent", note: note || (phone || c.email ? "Texting and email aren't set up" : "No phone or email given") };
    await save(lead.id, check);
    return check;
  } catch (e) {
    console.error("contact check failed", e);
    return null;
  }
}

/** A "wasn't me": cancel the request's upcoming visits, stop the AI, and tell the team. */
async function denied(b: Business, lead: { id: string; title: string }, c: Contact, check: ContactCheck, reply: string) {
  await save(lead.id, { ...check, status: "denied", at: new Date().toISOString(), reply: reply.slice(0, 200) });
  const gone = await db
    .delete(schema.scheduleEvents)
    .where(and(eq(schema.scheduleEvents.leadId, lead.id), isNull(schema.scheduleEvents.jobId), gt(schema.scheduleEvents.startsAt, new Date())))
    .returning({ id: schema.scheduleEvents.id });
  await db.update(schema.chatConversations).set({ aiPaused: true }).where(eq(schema.chatConversations.contactId, c.id));
  await notify(b, "needsReply", {
    title: `Possible prank: ${`${c.firstName} ${c.lastName}`.trim()} says the request wasn't from them`,
    detail: `They replied "${reply.slice(0, 80)}".${gone.length ? ` ${gone.length} booked visit${gone.length === 1 ? " was" : "s were"} cancelled.` : ""} Don't go out until you've spoken with someone.`,
    path: `/b/${b.slug}/leads/${lead.id}`,
  });
}

/** Latest request of this contact still waiting for a text answer (sent in the last 14 days). */
async function pendingByText(c: Contact) {
  const [row] = await db
    .select({ id: leads.id, title: leads.title, check: leads.contactCheck })
    .from(leads)
    .where(and(eq(leads.contactId, c.id), sql`${leads.contactCheck}->>'status' = 'pending'`, sql`${leads.contactCheck}->>'via' = 'text'`))
    .orderBy(desc(leads.createdAt))
    .limit(1);
  if (!row?.check?.sentAt || Date.now() - new Date(row.check.sentAt).getTime() > 14 * 864e5) return null;
  return row as { id: string; title: string; check: ContactCheck };
}

/**
 * An incoming text: is it the answer to a confirmation? Returns what happened, so the caller can
 * skip the AI ("confirmed"/"denied") or carry on (null).
 */
export async function handleConfirmReply(b: Business, c: Contact, body: string) {
  const pending = await pendingByText(c);
  if (!pending) return null;
  if (YES.test(body)) {
    await save(pending.id, { ...pending.check, status: "confirmed", at: new Date().toISOString() });
    return "confirmed" as const;
  }
  if (NO.test(body) || OPT_OUT.test(body)) {
    await denied(b, pending, c, pending.check, body);
    return "denied" as const;
  }
  return null;
}

/** The email confirm page. */
export async function checkByToken(token: string) {
  if (!/^[\w-]{20,40}$/.test(token)) return null;
  const [row] = await db
    .select({ lead: leads, c: contacts, b: schema.businesses })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .innerJoin(schema.businesses, eq(schema.businesses.id, leads.businessId))
    .where(sql`${leads.contactCheck}->>'token' = ${token}`);
  return row ?? null;
}

export async function answerByToken(token: string, yes: boolean) {
  const row = await checkByToken(token);
  if (!row?.lead.contactCheck) return null;
  const check = row.lead.contactCheck;
  if (check.status === "confirmed" || check.status === "denied") return check.status;
  if (yes) await save(row.lead.id, { ...check, status: "confirmed", at: new Date().toISOString() });
  else await denied(row.b, row.lead, row.c, check, "This wasn't me (email link)");
  return yes ? "confirmed" : "denied";
}

/** Staff confirmed it themselves (called the customer, met them, they texted from that number…). */
export async function markConfirmedByStaff(leadId: string, by: string) {
  const [lead] = await db.select({ check: leads.contactCheck }).from(leads).where(eq(leads.id, leadId));
  await save(leadId, { ...(lead?.check ?? {}), status: "confirmed", via: "staff", by, at: new Date().toISOString(), token: undefined });
}

/** Short label and tone for a lead's check, for badges. */
export function checkBadge(check: ContactCheck | null | undefined): { label: string; tone: "good" | "warn" | "bad"; detail: string } | null {
  if (!check) return null;
  const when = (iso?: string) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "");
  switch (check.status) {
    case "confirmed":
      return { label: check.via === "staff" ? "Contact confirmed" : `Confirmed by ${check.via === "email" ? "email" : "text"}`, tone: "good", detail: check.via === "staff" ? `Marked confirmed by ${check.by ?? "the team"} ${when(check.at)}` : check.note ?? `They confirmed the request (and the address in it) ${when(check.at)}` };
    case "denied":
      return { label: "Not them: possible prank", tone: "bad", detail: `The person at ${check.to ?? "that number"} said it wasn't them${check.reply ? `: "${check.reply}"` : ""}. Speak with the customer before going out.` };
    case "pending":
      return { label: "Unconfirmed contact", tone: "warn", detail: `Asked by ${check.via === "email" ? "email" : "text"} ${when(check.sentAt)} to confirm; no answer yet. Call them before going out.` };
    default:
      return { label: "Unconfirmed contact", tone: "warn", detail: `Couldn't ask them to confirm (${check.note ?? "not sent"}). Call them before going out.` };
  }
}

/** Daily: tell the team about tomorrow's site visits whose customer hasn't confirmed. */
export async function unconfirmedVisitsSoon() {
  const from = new Date();
  const to = new Date(Date.now() + 36 * 3600e3);
  const rows = await db
    .select({ b: schema.businesses, e: schema.scheduleEvents, lead: leads })
    .from(schema.scheduleEvents)
    .innerJoin(leads, eq(leads.id, schema.scheduleEvents.leadId))
    .innerJoin(schema.businesses, eq(schema.businesses.id, schema.scheduleEvents.businessId))
    .where(and(isNull(schema.scheduleEvents.jobId), gt(schema.scheduleEvents.startsAt, from), sql`${schema.scheduleEvents.startsAt} < ${to}`, sql`${leads.contactCheck}->>'status' in ('pending', 'unsent')`, eq(schema.businesses.archived, false)));
  for (const r of rows)
    await notify(r.b, "needsReply", { title: `Unconfirmed: ${r.e.title}`, detail: "The customer hasn't confirmed this request is theirs. Call them before driving out.", path: `/b/${r.b.slug}/leads/${r.lead.id}` });
  return rows.length;
}
