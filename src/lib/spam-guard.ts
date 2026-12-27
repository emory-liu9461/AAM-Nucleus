import type { Business } from "@/db/schema";
import { allow, count, record } from "./rate-limit";
import { toE164 } from "./twilio";

/*
 * Spam and cost protection for everything the public can trigger: website chat, texts,
 * calls and the quote form. Each AI reply, text and forwarded call costs money, so a person
 * (or a bot) hammering the site or the phone number is cut off well before the bill grows.
 * Limits are per sender (IP address or phone number) and per business. Real customers never
 * come close to them.
 */
export const GUARD = {
  aiPerDay: 300, // AI replies per business per day, all channels (the owner can change it)
  chatPerIpPerHour: 40, // website chat messages from one visitor
  chatPerIpPerDay: 120,
  newChatsPerDay: 200, // new website chats per business per day
  textsPerNumberPerHour: 12, // texts from one number before the AI and alerts stop for it
  textsPerNumberPerDay: 40,
  callsPerNumberPerHour: 4, // calls from one number before further calls are rejected
  callsPerNumberPerDay: 10,
  callsPerHour: 40, // calls per business per hour
  textBacksPerDay: 60, // missed-call text-backs per business per day
  transcriptionsPerDay: 60, // voicemail transcriptions per business per day
  alertTextsPerHour: 20, // alert texts to the team per business per hour (emails still go)
};

const DAY = 24 * 60;

/** Most AI replies a day for this business. */
export const aiPerDay = (b: Pick<Business, "phoneSettings">) => {
  const n = Number(b.phoneSettings?.aiPerDay);
  return Number.isFinite(n) && n > 0 ? Math.min(5000, Math.round(n)) : GUARD.aiPerDay;
};

/** Count something that was stopped, for the counter on the settings page. */
export const noteBlocked = (b: Pick<Business, "id">, what: "chat" | "text" | "call" | "ai") => record(`spam:${b.id}:${what}`).catch(() => {});

/** Stopped events in the last 24 hours, by kind. */
export async function blockedToday(b: Pick<Business, "id">) {
  const [chat, text, call, ai] = await Promise.all((["chat", "text", "call", "ai"] as const).map((w) => count(`spam:${b.id}:${w}`, DAY)));
  return { chat, text, call, ai };
}

/** Is this phone number on the business's block list? */
export function isBlocked(b: Pick<Business, "phoneSettings">, phone: string) {
  const n = toE164(phone.replace(/^whatsapp:/i, ""));
  if (!n) return false;
  return (b.phoneSettings?.blocked ?? []).includes(n);
}

/** Room for one more AI reply today (counts it). */
export async function aiBudget(b: Business) {
  if (await allow(`ai-day:${b.id}`, aiPerDay(b), DAY)) return true;
  // Tell the team once when the day's limit is reached.
  if (await allow(`ai-day-alert:${b.id}`, 1, DAY)) {
    const { notify } = await import("./alerts");
    await notify(b, "needsReply", { title: `The AI reached today's limit of ${aiPerDay(b)} replies and has stopped answering until tomorrow (spam protection)`, path: `/b/${b.slug}/inbox/settings` });
  }
  await noteBlocked(b, "ai");
  return false;
}

/** One more website chat message from this visitor? */
export async function chatAllowed(b: Business, ipHash: string, isNew: boolean) {
  const ok =
    (await allow(`chat-ip-h:${b.id}:${ipHash}`, GUARD.chatPerIpPerHour, 60)) &&
    (await allow(`chat-ip-d:${b.id}:${ipHash}`, GUARD.chatPerIpPerDay, DAY)) &&
    (!isNew || (await allow(`chat-new:${b.id}`, GUARD.newChatsPerDay, DAY)));
  if (!ok) await noteBlocked(b, "chat");
  return ok;
}

/** Should this incoming text get the AI and alerts? (Over the limit, it is still saved in the Inbox.) */
export async function textAllowed(b: Business, phone: string) {
  const ok = (await allow(`text-h:${b.id}:${phone}`, GUARD.textsPerNumberPerHour, 60)) && (await allow(`text-d:${b.id}:${phone}`, GUARD.textsPerNumberPerDay, DAY));
  if (!ok) await noteBlocked(b, "text");
  return ok;
}

/** Should this incoming call be put through (rung, voicemail)? */
export async function callAllowed(b: Business, phone: string) {
  const ok =
    (await allow(`call-h:${b.id}:${phone}`, GUARD.callsPerNumberPerHour, 60)) &&
    (await allow(`call-d:${b.id}:${phone}`, GUARD.callsPerNumberPerDay, DAY)) &&
    (await allow(`call-all:${b.id}`, GUARD.callsPerHour, 60));
  if (!ok) await noteBlocked(b, "call");
  return ok;
}

export const textBackAllowed = (b: Pick<Business, "id">) => allow(`textback:${b.id}`, GUARD.textBacksPerDay, DAY);
export const transcribeAllowed = (b: Pick<Business, "id">) => allow(`transcribe:${b.id}`, GUARD.transcriptionsPerDay, DAY);
export const alertTextAllowed = (b: Pick<Business, "id">) => allow(`alert-text:${b.id}`, GUARD.alertTextsPerHour, 60);
