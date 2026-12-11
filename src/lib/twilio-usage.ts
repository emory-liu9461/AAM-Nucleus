import { and, eq, gte, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { apiBase } from "@/lib/test-hooks";
import { smsSegments } from "./sms-cost";

/*
 * What phone and texting cost this month. The bill comes from Twilio's own Usage Records (the
 * whole Twilio account, so all businesses together); per-business counts come from Nucleus's log.
 */

type UsageRecord = { category: string; description: string; price: string; price_unit: string; count: string; usage: string; usage_unit: string };
export type TwilioBill = { total: number; currency: string; lines: { label: string; price: number; detail: string }[] };

const LINES: [string, string][] = [
  ["sms", "Texts"],
  ["sms-messages-carrierfees", "Carrier fees on texts"],
  ["mms", "Picture messages"],
  ["calls", "Calls"],
  ["recordings", "Voicemail recordings"],
  ["phonenumbers", "Phone numbers"],
];

let cache: { at: number; bill: TwilioBill | { error: string } } | null = null;

/** This month's Twilio bill so far, by category. Cached for 15 minutes. */
export async function twilioBillThisMonth(): Promise<TwilioBill | { error: string }> {
  if (cache && Date.now() - cache.at < 15 * 60e3) return cache.bill;
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!sid || !token) return { error: "Twilio isn't connected." };
  let bill: TwilioBill | { error: string };
  try {
    const api = apiBase("TWILIO_API_BASE", "https://api.twilio.com");
    const res = await fetch(`${api}/2010-04-01/Accounts/${sid}/Usage/Records/ThisMonth.json?PageSize=1000`, {
      headers: { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`Twilio ${res.status}`);
    const recs = ((await res.json()) as { usage_records?: UsageRecord[] }).usage_records ?? [];
    const by = new Map(recs.map((r) => [r.category, r]));
    const total = by.get("totalprice");
    bill = {
      total: Number(total?.price ?? 0),
      currency: (total?.price_unit ?? recs[0]?.price_unit ?? "usd").toUpperCase(),
      lines: LINES.flatMap(([cat, label]) => {
        const r = by.get(cat);
        if (!r || !Number(r.price)) return [];
        const detail = r.usage_unit === "minutes" ? `${Number(r.usage).toLocaleString()} min` : r.usage_unit === "segments" ? `${Number(r.usage).toLocaleString()} segments` : `${Number(r.count).toLocaleString()} ${r.usage_unit === "phonenumbers" ? (Number(r.count) === 1 ? "number" : "numbers") : r.usage_unit || ""}`.trim();
        return [{ label, price: Number(r.price), detail }];
      }),
    };
  } catch (e) {
    bill = { error: `Couldn't read the bill from Twilio (${e instanceof Error ? e.message : "error"}). It's in the Twilio console under Monitor → Usage.` };
  }
  cache = { at: Date.now(), bill };
  return bill;
}

export type BusinessTexting = {
  sent: number;
  segments: number;
  received: number;
  byWho: { assistant: number; system: number; staff: number };
  unicode: number; // sent texts that went out in pricier Unicode segments
  callMinutes: number;
  calls: number;
};

/** This month's texting and calling for one business, from Nucleus's own log. */
export async function businessTexting(businessId: string, since: Date): Promise<BusinessTexting> {
  const { inboxMessages, calls } = schema;
  const out = await db
    .select({ body: inboxMessages.body, author: inboxMessages.author })
    .from(inboxMessages)
    .where(and(eq(inboxMessages.businessId, businessId), eq(inboxMessages.channel, "sms"), eq(inboxMessages.direction, "out"), eq(inboxMessages.status, "sent"), gte(inboxMessages.createdAt, since)));
  const [inn] = await db
    .select({ n: sql<number>`count(*)` })
    .from(inboxMessages)
    .where(and(eq(inboxMessages.businessId, businessId), eq(inboxMessages.channel, "sms"), eq(inboxMessages.direction, "in"), gte(inboxMessages.createdAt, since)));
  const [c] = await db
    .select({ n: sql<number>`count(*)`, secs: sql<number>`coalesce(sum(${calls.durationSec}), 0)` })
    .from(calls)
    .where(and(eq(calls.businessId, businessId), gte(calls.createdAt, since)));
  const r: BusinessTexting = { sent: out.length, segments: 0, received: Number(inn?.n ?? 0), byWho: { assistant: 0, system: 0, staff: 0 }, unicode: 0, calls: Number(c?.n ?? 0), callMinutes: Math.ceil(Number(c?.secs ?? 0) / 60) };
  for (const m of out) {
    const s = smsSegments(m.body);
    r.segments += s.segments;
    if (s.encoding === "Unicode") r.unicode++;
    if (m.author === "assistant" || m.author === "system" || m.author === "staff") r.byWho[m.author] += s.segments;
  }
  return r;
}
