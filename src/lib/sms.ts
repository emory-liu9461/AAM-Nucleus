import { testSmsTarget } from "./test-mode";
import { readLater } from "./intake-scope";
import { nameFromOtherBusinesses } from "./contact-match";
import { randomBytes } from "node:crypto";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, ChatConversation, Contact, PhoneSettings } from "@/db/schema";
import { assistantConfigured, chatTurn } from "./assistant";
import { threadLead } from "./thread-lead";
import { alertFieldCrew } from "./field-alerts";
import { OPT_IN, OPT_OUT, prettyPhone, sendTwilioSms, toE164, twilioConfigured } from "./twilio";
import { notify } from "./alerts";
import { smsSafe } from "./sms-cost";
import { allow } from "./rate-limit";
import { isBlocked, noteBlocked, textAllowed, textBackAllowed } from "./spam-guard";
import { handleConfirmReply } from "./contact-check";

/*
 * Text messaging and missed-call handling for each business's Twilio number.
 * One SMS conversation per customer number (reused for 30 days), shared by the AI
 * assistant and staff. Staff replying pauses the AI for that conversation.
 */

const { businesses, contacts, leads, chatConversations, inboxMessages } = schema;

export const DEFAULT_PHONE: Required<Omit<PhoneSettings, "number" | "forwardTo" | "whatsapp" | "whatsappNumber" | "blocked" | "aiPerDay" | "confirmLeads" | "trackingNumbers">> = {
  ringSeconds: 20,
  whisper: true,
  voicemail: true,
  transcribeVoicemail: true,
  missedCallTextBack: true,
  missedCallMessage: "Hi, this is {business}. Sorry we missed your call! How can we help? You can reply here to ask a question or book a free site visit.",
  smsAssistant: true,
  crewReplyTexts: false, // each one is a billed text
};

export function phoneSettings(b: Pick<Business, "phoneSettings">) {
  const p = b.phoneSettings ?? {};
  return {
    ...DEFAULT_PHONE,
    ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== null && v !== "")),
    forwardTo: p.forwardTo ?? [],
    number: p.number ?? null,
  } as typeof DEFAULT_PHONE & { number: string | null; forwardTo: string[] };
}

/** Which business owns the Twilio number that was called or texted. */
export async function businessByTwilioNumber(to: string) {
  const n = toE164(to.replace(/^whatsapp:/i, ""));
  if (!n) return null;
  const [b] = await db
    .select()
    .from(businesses)
    .where(and(sql`(${businesses.phoneSettings}->>'number' = ${n} or ${businesses.phoneSettings}->>'whatsappNumber' = ${n} or coalesce(${businesses.phoneSettings}->'trackingNumbers', '[]'::jsonb) @> ${JSON.stringify([{ number: n }])}::jsonb)`, eq(businesses.archived, false)));
  return b ?? null;
}

/** The lead source of a tracking number that was called or texted (null for the main number). */
export function trackedSource(b: Pick<Business, "phoneSettings">, to: string): Contact["source"] | null {
  const n = toE164(to.replace(/^whatsapp:/i, ""));
  const t = (b.phoneSettings?.trackingNumbers ?? []).find((x) => x.number === n);
  return t ? (t.source as Contact["source"]) : null;
}

export type TextChannel = "sms" | "whatsapp";
/** Twilio addresses WhatsApp numbers as "whatsapp:+1…". */
const twilioAddr = (n: string, ch: TextChannel) => (ch === "whatsapp" ? `whatsapp:${n}` : n);
export const whatsappSender = (b: Pick<Business, "phoneSettings">) => {
  const p = phoneSettings(b);
  return b.phoneSettings?.whatsapp ? (b.phoneSettings.whatsappNumber || p.number) : null;
};

/** Find the contact for a phone number (matching on digits), or create one named after the number. */
export async function contactForPhone(b: Business, phone: string, source?: Contact["source"] | null): Promise<Contact> {
  const digits = phone.replace(/\D/g, "").slice(-10);
  const [found] = await db
    .select()
    .from(contacts)
    .where(and(eq(contacts.businessId, b.id), sql`right(regexp_replace(coalesce(${contacts.phone}, ''), '\\D', '', 'g'), 10) = ${digits}`))
    // A past customer with a real name beats a later record saved under the number.
    .orderBy(sql`(${contacts.firstName} ~ '[0-9]{3}' or ${contacts.firstName} !~ '[[:alpha:]]')`, contacts.createdAt)
    .limit(1);
  if (found) return found;
  // New here, but maybe a customer of another of your businesses: use their name.
  const known = await nameFromOtherBusinesses(phone, b.id);
  const [c] = await db
    .insert(contacts)
    .values({ businessId: b.id, firstName: known?.firstName ?? prettyPhone(phone), lastName: known?.lastName ?? "", email: known?.email ?? null, phone: prettyPhone(phone), source: source ?? "phone" })
    .returning();
  return c;
}

/** An open lead for this contact from the last 60 days, or a new one ("Text message" / "Missed call"). */
export async function leadForContact(b: Business, contact: Contact, title: "Text message" | "Missed call" | "Phone call" | "WhatsApp message" | "Facebook message" | "Instagram message", source?: Contact["source"] | null) {
  const since = new Date(Date.now() - 60 * 864e5);
  const [open] = await db
    .select({ id: leads.id })
    .from(leads)
    .where(and(eq(leads.contactId, contact.id), eq(leads.businessId, b.id), gte(leads.createdAt, since), sql`${leads.stage} not in ('won','lost')`))
    .orderBy(desc(leads.createdAt))
    .limit(1);
  if (open) return { id: open.id, created: false };
  const [l] = await db
    .insert(leads)
    .values({ businessId: b.id, contactId: contact.id, title, source: source ?? contact.source, attribution: { channel: "chat", formName: title === "Missed call" || title === "Phone call" ? "phone-call" : title === "WhatsApp message" ? "whatsapp" : title === "Facebook message" ? "messenger" : title === "Instagram message" ? "instagram" : "sms" } })
    .returning({ id: leads.id });
  return { id: l.id, created: true };
}

/** The ongoing text conversation with this number, or a new one. */
export async function smsConversation(b: Business, phone: string, contact: Contact, leadId: string | null, channel: TextChannel | "messenger" | "instagram" = "sms"): Promise<ChatConversation> {
  const since = new Date(Date.now() - 30 * 864e5);
  const [existing] = await db
    .select()
    .from(chatConversations)
    .where(and(eq(chatConversations.businessId, b.id), eq(chatConversations.channel, channel), eq(chatConversations.address, phone), gte(chatConversations.updatedAt, since)))
    .orderBy(desc(chatConversations.updatedAt))
    .limit(1);
  if (existing) {
    // Re-attach the person (e.g. after their contact was deleted and re-created) and the lead if missing.
    const patch = { ...(!existing.leadId && leadId ? { leadId } : {}), ...(existing.contactId !== contact.id ? { contactId: contact.id } : {}) };
    if (Object.keys(patch).length) {
      await db.update(chatConversations).set(patch).where(eq(chatConversations.id, existing.id));
      Object.assign(existing, patch);
    }
    return existing;
  }
  const [c] = await db
    .insert(chatConversations)
    .values({ businessId: b.id, channel, address: phone, token: randomBytes(24).toString("hex"), contactId: contact.id, leadId, attribution: { channel: "chat", formName: channel } })
    .returning();
  return c;
}

/**
 * Send a text from the business number and log it. Respects STOP opt-outs.
 * Returns the logged message, or an error string.
 */
export async function sendBusinessSms(
  b: Business,
  to: string,
  body: string,
  opts: { conversationId?: string | null; contactId?: string | null; author: "assistant" | "staff" | "system"; sentById?: string | null; statusCallback?: string; channel?: TextChannel; leadId?: string | null },
) {
  const p = phoneSettings(b);
  const channel = opts.channel ?? "sms";
  const from = channel === "whatsapp" ? whatsappSender(b) : p.number;
  if (!from) return { error: channel === "whatsapp" ? "WhatsApp isn't turned on for this business (Inbox → Settings)." : "This business has no phone number set up." } as const;
  if (!twilioConfigured()) return { error: "Twilio isn't connected (add TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN)." } as const;
  if (opts.contactId && channel === "sms") {
    const [c] = await db.select({ out: contacts.smsOptOut }).from(contacts).where(eq(contacts.id, opts.contactId));
    if (c?.out) return { error: "This customer replied STOP, so they can't be texted until they reply START." } as const;
  }
  // Logged exactly as sent: plain punctuation for texts, and no emoji in automated ones (cheaper segments).
  const text = (channel === "sms" ? smsSafe(body, { dropEmoji: opts.author !== "staff" }) : body.trim()).slice(0, 1500);
  let sid: string | null = null;
  let status = "sent";
  let error: string | undefined;
  try {
    // Test mode: it goes to the owner's test phone instead, marked with who it was for.
    const target = testSmsTarget(b, to, text);
    if (!target) throw new Error("Test mode is on: add your test phone (Settings → Testing) to receive customer texts.");
    sid = await sendTwilioSms(twilioAddr(from, channel), twilioAddr(target.to, channel), target.body, { statusCallback: opts.statusCallback, automated: opts.author !== "staff" });
  } catch (e) {
    status = "failed";
    error = e instanceof Error ? e.message : "send failed";
    // WhatsApp only allows free-form replies within 24 hours of the customer's last message.
    if (channel === "whatsapp" && /63016/.test(error)) error = "WhatsApp only allows replies within 24 hours of the customer's last message. Text or call them instead.";
    console.error("sms send failed", error);
  }
  const [m] = await db
    .insert(inboxMessages)
    .values({
      channel, businessId: b.id, conversationId: opts.conversationId ?? null, contactId: opts.contactId ?? null,
      direction: "out", author: opts.author, body: text, fromAddr: from, toAddr: to, externalId: sid, status, sentById: opts.sentById ?? null,
      leadId: opts.leadId ?? (await threadLead(opts.conversationId)),
    })
    .returning();
  if (opts.conversationId) await db.update(chatConversations).set({ updatedAt: new Date() }).where(eq(chatConversations.id, opts.conversationId));
  return error ? ({ error, message: m } as const) : ({ message: m } as const);
}

/** Automatic AI text replies allowed per conversation per hour (a cost cap). */
export const AI_REPLIES_PER_HOUR = 8;

/** Handle one incoming text. Logs it, handles STOP/START, and (if on) lets the AI reply. */
export async function handleInboundSms(b: Business, rawFrom: string, body: string, sid: string | null, to = "") {
  const via = trackedSource(b, to);
  const channel: TextChannel = /^whatsapp:/i.test(rawFrom) ? "whatsapp" : "sms";
  const from = rawFrom.replace(/^whatsapp:/i, "");
  const phone = toE164(from) ?? from;
  // Spam protection: blocked numbers are ignored completely (no contact, no lead, no reply).
  if (isBlocked(b, phone)) {
    await noteBlocked(b, "text");
    return { replied: false, reason: "blocked" };
  }
  const contact = await contactForPhone(b, phone, via);
  const lead = await leadForContact(b, contact, channel === "whatsapp" ? "WhatsApp message" : "Text message", via);
  const leadId = lead.id;
  const conv = await smsConversation(b, phone, contact, leadId, channel);
  const p = phoneSettings(b);
  const aboutLead = await threadLead(conv.id);
  await db.insert(inboxMessages).values({
    channel, businessId: b.id, conversationId: conv.id, contactId: contact.id, direction: "in", author: "customer",
    body: body.slice(0, 1600), fromAddr: phone, toAddr: (channel === "whatsapp" ? whatsappSender(b) : p.number) ?? "", externalId: sid, status: "received",
    leadId: aboutLead,
  });
  await db.update(chatConversations).set({ updatedAt: new Date() }).where(eq(chatConversations.id, conv.id));
  // Spam protection: a number sending a flood of texts is still saved in the Inbox, but gets no
  // AI reply, no AI reading and no alerts (each of those costs money) until it slows down.
  const flooded = !(await textAllowed(b, phone));
  // What they said about the job goes into the request's draft job description (after the reply is sent).
  if (!flooded) readLater(b, aboutLead ?? leadId);

  // Their answer to "Reply YES to confirm, or NO if this wasn't you" (anti-prank check on web requests).
  if (channel === "sms") {
    const answer = await handleConfirmReply(b, contact, body);
    if (answer === "confirmed") {
      await sendBusinessSms(b, phone, "Thanks, you're confirmed! We'll be in touch soon. You can reply here any time with questions or photos of the job.", { conversationId: conv.id, contactId: contact.id, author: "system" });
      return { replied: true, reason: "confirmed" };
    }
    if (answer === "denied" && !OPT_OUT.test(body)) {
      await sendBusinessSms(b, phone, "Sorry about that! We've cancelled the request and won't text this number again.", { conversationId: conv.id, contactId: contact.id, author: "system" });
      await db.update(contacts).set({ smsOptOut: true }).where(eq(contacts.id, contact.id));
      return { replied: true, reason: "denied" };
    }
  }
  // Twilio sends the carrier-required STOP/START confirmations itself; we just record the choice.
  // (WhatsApp has its own block/opt-out, so this is for texts only.)
  if (channel === "sms" && OPT_OUT.test(body)) {
    await db.update(contacts).set({ smsOptOut: true }).where(eq(contacts.id, contact.id));
    return { replied: false, reason: "opted-out" };
  }
  if (channel === "sms" && OPT_IN.test(body) && contact.smsOptOut) {
    await db.update(contacts).set({ smsOptOut: false }).where(eq(contacts.id, contact.id));
    return { replied: false, reason: "opted-in" };
  }
  if (channel === "sms" && contact.smsOptOut) return { replied: false, reason: "opted-out" };
  if (flooded) return { replied: false, reason: "flood" };
  const who = /^[+(\d]/.test(contact.firstName) ? prettyPhone(phone) : `${contact.firstName} ${contact.lastName}`.trim();
  if (!lead.created) await alertFieldCrew(b, aboutLead, who, body).catch((e) => console.error("crew alert:", e));
  // Short codes and other automated senders (bank codes, delivery notices, other bots) never get an
  // AI reply: it would cost a text and can start a reply loop between two robots.
  const automatedSender = channel === "sms" && phone.replace(/\D/g, "").length < 10;
  const aiOff = !p.smsAssistant || conv.aiPaused || !assistantConfigured() || automatedSender;
  if (automatedSender) {
    // Logged in the Inbox, but no alert texts for automated senders.
  } else if (lead.created) {
    await notify(b, "newLead", { title: `New ${channel === "whatsapp" ? "WhatsApp message" : "text"} from ${who}`, detail: `"${body.slice(0, 120)}"${aiOff ? "" : " · the AI is replying"}`, path: `/b/${b.slug}/inbox?c=${conv.id}` });
  } else if (aiOff && !(await alertedRecently(conv.id))) {
    await notify(b, "needsReply", { title: `${channel === "whatsapp" ? "WhatsApp message" : "Text"} from ${who} needs a reply`, detail: `"${body.slice(0, 120)}"`, path: `/b/${b.slug}/inbox?c=${conv.id}` });
  }
  if (aiOff) return { replied: false, reason: "ai-off" };

  // One AI turn at a time per conversation, using the latest history.
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${conv.id}))`);
    const [fresh] = await db.select().from(chatConversations).where(eq(chatConversations.id, conv.id));
    if (!fresh || fresh.aiPaused) return { replied: false, reason: "ai-off" };
    if (fresh.userTurns >= 40) return { replied: false, reason: "limit" };
    // Spending cap: at most AI_REPLIES_PER_HOUR automatic replies per conversation per hour. Real
    // customers never need more; a runaway exchange (another auto-responder) stops here.
    const [recent] = await db
      .select({ n: sql<number>`count(*)` })
      .from(inboxMessages)
      .where(and(eq(inboxMessages.conversationId, conv.id), eq(inboxMessages.direction, "out"), eq(inboxMessages.author, "assistant"), gte(inboxMessages.createdAt, new Date(Date.now() - 60 * 60e3))));
    if (Number(recent?.n ?? 0) >= AI_REPLIES_PER_HOUR) {
      if (await allow(`ai-cap:${conv.id}`, 1, 60)) await notify(b, "needsReply", { title: `${who} is sending a lot of texts: the AI paused replies for the hour`, path: `/b/${b.slug}/inbox?c=${conv.id}` });
      return { replied: false, reason: "hourly-cap" };
    }
    const turn = await chatTurn(b, fresh, body, `${channel}:${phone}`);
    if (!turn.reply) return { replied: false, reason: "no-reply" };
    const sent = await sendBusinessSms(b, phone, turn.reply, { conversationId: conv.id, contactId: contact.id, author: "assistant", channel });
    return { replied: !("error" in sent && sent.error), reason: "ai" };
  });
}

/** Only one "needs a reply" alert per conversation every 30 minutes, however many texts arrive. */
export async function alertedRecently(conversationId: string) {
  const [r] = await db
    .select({ n: sql<number>`count(*)` })
    .from(inboxMessages)
    .where(and(eq(inboxMessages.conversationId, conversationId), eq(inboxMessages.direction, "in"), gte(inboxMessages.createdAt, new Date(Date.now() - 30 * 60e3))));
  return Number(r?.n ?? 0) > 1; // the message just received counts as one
}

/** After a missed call: text the caller so the conversation can continue by SMS. */
export async function missedCallTextBack(b: Business, from: string, to = "") {
  const via = trackedSource(b, to);
  const p = phoneSettings(b);
  const phone = toE164(from);
  if (!phone || !p.missedCallTextBack || isBlocked(b, phone)) return false;
  const contact = await contactForPhone(b, phone, via);
  if (contact.smsOptOut) return false;
  // One text-back per caller every 12 hours: callers often try several times, and once they have
  // the text the conversation carries on there. (Each text-back is a billed text.)
  const recent = await db
    .select({ id: inboxMessages.id })
    .from(inboxMessages)
    .where(and(eq(inboxMessages.businessId, b.id), eq(inboxMessages.toAddr, phone), eq(inboxMessages.author, "system"), eq(inboxMessages.channel, "sms"), gte(inboxMessages.createdAt, new Date(Date.now() - 12 * 60 * 60e3))))
    .limit(1);
  if (recent.length) return false;
  if (!(await textBackAllowed(b))) return false; // spam protection: a daily ceiling per business
  const { id: leadId } = await leadForContact(b, contact, "Missed call", via);
  const conv = await smsConversation(b, phone, contact, leadId);
  // "Sample Painting Co." + "." should read "Co." not "Co.."
  const text = p.missedCallMessage.replace(/\{business\}\./g, `${b.name.replace(/\.+$/, "")}.`).replace(/\{business\}/g, b.name);
  const sent = await sendBusinessSms(b, phone, text, { conversationId: conv.id, contactId: contact.id, author: "system" });
  // Put the text-back into the AI's history too, so its next reply has context.
  if (!("error" in sent && sent.error)) {
    await db
      .update(chatConversations)
      .set({ messages: sql`${chatConversations.messages} || ${JSON.stringify([{ role: "user", content: "[The customer called and nobody answered. This automatic text was sent to them:]" }, { role: "assistant", content: text }])}::jsonb` })
      .where(eq(chatConversations.id, conv.id));
  }
  return !("error" in sent && sent.error);
}

/** Text and email threads for the Inbox, newest first. */
export async function smsThreads(businessId: string, limit = 50) {
  const convs = await db
    .select({ conv: chatConversations, contact: contacts })
    .from(chatConversations)
    .leftJoin(contacts, eq(contacts.id, chatConversations.contactId))
    .where(and(eq(chatConversations.businessId, businessId), inArray(chatConversations.channel, ["sms", "email", "whatsapp", "messenger", "instagram"])))
    .orderBy(desc(chatConversations.updatedAt))
    .limit(limit);
  if (!convs.length) return [];
  const last = await db
    .selectDistinctOn([inboxMessages.conversationId], { conversationId: inboxMessages.conversationId, body: inboxMessages.body, author: inboxMessages.author, createdAt: inboxMessages.createdAt })
    .from(inboxMessages)
    .where(inArray(inboxMessages.conversationId, convs.map((c) => c.conv.id)))
    .orderBy(inboxMessages.conversationId, desc(inboxMessages.createdAt));
  const byConv = Object.fromEntries(last.map((l) => [l.conversationId, l]));
  return convs.map((c) => ({ ...c, last: byConv[c.conv.id] ?? null }));
}
