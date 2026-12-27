import { randomBytes } from "node:crypto";
import { and, asc, eq, isNull, ne, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, Contact, Lead, Quote } from "@/db/schema";
import { emailSettings, postmarkConfigured, sendBusinessEmail } from "./email";
import { phoneSettings, sendBusinessSms } from "./sms";
import { toE164, twilioConfigured } from "./twilio";
import { greetingName } from "./names";
import { moneyExact } from "./format";

/*
 * Referral rewards: every customer has their own link to the business's quote request form
 * (/f/<form key>?r=<code>). A request that comes in through it (or that the office marks as referred
 * by them) earns that customer a discount on their next job once it becomes a job. The discount goes
 * on their next quote automatically, and is used when they accept it.
 */

const { contacts, leads, referralRewards, quotes } = schema;

export const DEFAULT_REFERRAL_MESSAGE =
  "Hi {name}, thank you for referring {referred} to {business}! As a thank-you, you've got {reward} your next job with us. It's taken off your next quote automatically.";

export function referralSettings(b: Pick<Business, "referralSettings">) {
  const r = b.referralSettings ?? {};
  const kind = r.kind === "amount" ? "amount" : "percent";
  const value = Number(r.value) > 0 ? Number(r.value) : kind === "percent" ? 10 : 100;
  return { enabled: r.enabled ?? false, kind, value, message: r.message?.trim() || DEFAULT_REFERRAL_MESSAGE } as const;
}

/** "10% off" or "$100.00 off". `value` is a percent, or cents. */
export const rewardText = (r: { kind: "percent" | "amount"; value: number }) => (r.kind === "percent" ? `${r.value}% off` : `${moneyExact(r.value)} off`);

/** The reward a new referral earns now, in stored units (percent, or cents). */
export const rewardFor = (b: Pick<Business, "referralSettings">) => {
  const s = referralSettings(b);
  return { kind: s.kind, value: s.kind === "percent" ? Math.min(100, Math.round(s.value)) : Math.round(s.value * 100) };
};

const appUrl = () => process.env.APP_URL?.replace(/\/$/, "") ?? "";

/** The customer's referral code, made the first time it's needed. */
export async function referralCode(contact: Pick<Contact, "id" | "referralCode">) {
  if (contact.referralCode) return contact.referralCode;
  for (let i = 0; i < 5; i++) {
    const code = randomBytes(6).toString("base64url").replace(/[-_]/g, "x").slice(0, 8);
    const [row] = await db.update(contacts).set({ referralCode: code }).where(and(eq(contacts.id, contact.id), isNull(contacts.referralCode))).returning({ code: contacts.referralCode }).catch(() => []);
    if (row?.code) return row.code;
    const [now] = await db.select({ code: contacts.referralCode }).from(contacts).where(eq(contacts.id, contact.id));
    if (now?.code) return now.code;
  }
  return null;
}

/** The customer's referral link (null when referrals are off or the request form isn't on). */
export async function referralLink(b: Pick<Business, "referralSettings" | "formEnabled" | "formKey">, contact: Pick<Contact, "id" | "referralCode">) {
  if (!referralSettings(b).enabled || !b.formEnabled || !b.formKey) return null;
  const code = await referralCode(contact);
  return code ? `${appUrl()}/f/${b.formKey}?r=${code}` : null;
}

/** Who a referral code belongs to (in this business). */
export async function referrerByCode(businessId: string, code: string | null | undefined) {
  if (!code || !/^[A-Za-z0-9]{4,16}$/.test(code)) return null;
  const [c] = await db.select().from(contacts).where(and(eq(contacts.businessId, businessId), eq(contacts.referralCode, code)));
  return c ?? null;
}

/**
 * The referred request became a job: the customer who referred it earns their reward (once per
 * request) and is thanked by text and/or email.
 */
export async function earnReferral(b: Business, lead: Pick<Lead, "id" | "contactId" | "referredById">) {
  if (!lead.referredById || lead.referredById === lead.contactId || !referralSettings(b).enabled) return null;
  const r = rewardFor(b);
  const [reward] = await db.insert(referralRewards).values({ businessId: b.id, referrerId: lead.referredById, leadId: lead.id, ...r }).onConflictDoNothing().returning();
  if (!reward) return null; // already earned for this request
  const [[referrer], [referred]] = await Promise.all([
    db.select().from(contacts).where(eq(contacts.id, lead.referredById)),
    db.select({ first: contacts.firstName, last: contacts.lastName }).from(contacts).where(eq(contacts.id, lead.contactId)),
  ]);
  if (referrer) {
    const text = referralSettings(b).message
      .replace(/\{name\}/g, greetingName(referrer))
      .replace(/\{business\}/g, b.name)
      .replace(/\{referred\}/g, `${referred?.first ?? ""} ${referred?.last ?? ""}`.trim() || "a friend")
      .replace(/\{reward\}/g, rewardText(r));
    const phone = toE164(referrer.phone);
    if (phone && !referrer.smsOptOut && phoneSettings(b).number && twilioConfigured()) await sendBusinessSms(b, phone, text, { contactId: referrer.id, author: "system" }).catch((e) => console.error("referral thanks:", e));
    if (referrer.email && emailSettings(b).fromAddress && postmarkConfigured()) await sendBusinessEmail(b, referrer.email, `Thank you for the referral · ${b.name}`, text, { contactId: referrer.id, author: "system" }).catch((e) => console.error("referral thanks:", e));
  }
  return reward;
}

/** The customer's oldest reward not yet used or on a quote (one whose quote was deleted counts as free again). */
export async function availableReward(contactId: string) {
  const [r] = await db
    .select()
    .from(referralRewards)
    // On a quote that was deleted or declined: free for the next one.
    .where(and(eq(referralRewards.referrerId, contactId), or(eq(referralRewards.status, "earned"), and(eq(referralRewards.status, "reserved"), or(isNull(referralRewards.quoteId), sql`${referralRewards.quoteId} in (select id from quotes where status = 'declined')`)))))
    .orderBy(asc(referralRewards.createdAt))
    .limit(1);
  return r ?? null;
}

/** The quote's discount from a reward: % off, or dollars off (the quote stores dollars). */
export const rewardDiscount = (r: { kind: "percent" | "amount"; value: number }) => ({ discountType: r.kind, discountValue: r.kind === "percent" ? String(r.value) : String(r.value / 100) });

/** Put a reward on a new quote (it's used when the quote is accepted). */
export const reserveReward = (rewardId: string, quoteId: string) => db.update(referralRewards).set({ status: "reserved", quoteId }).where(and(eq(referralRewards.id, rewardId), ne(referralRewards.status, "used")));

/** The reward on this quote, if any. */
export async function quoteReward(quoteId: string) {
  const [r] = await db
    .select({ reward: referralRewards, referred: leads.title, first: contacts.firstName, last: contacts.lastName })
    .from(referralRewards)
    .innerJoin(leads, eq(leads.id, referralRewards.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(eq(referralRewards.quoteId, quoteId));
  return r ? { ...r.reward, referredName: `${r.first} ${r.last}`.trim() } : null;
}

/** The quote was accepted: its reward is used. (A declined or deleted quote frees its reward: see availableReward.) */
export async function settleReward(q: Pick<Quote, "id">, accepted: boolean) {
  await db
    .update(referralRewards)
    .set(accepted ? { status: "used", usedAt: new Date() } : { status: "earned", quoteId: null })
    .where(and(eq(referralRewards.quoteId, q.id), ne(referralRewards.status, "used")));
}

/** Referral rewards a customer has: earned (waiting), on a quote, used. */
export async function rewardsFor(contactId: string) {
  return db
    .select({ reward: referralRewards, first: contacts.firstName, last: contacts.lastName })
    .from(referralRewards)
    .innerJoin(leads, eq(leads.id, referralRewards.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(eq(referralRewards.referrerId, contactId))
    .orderBy(asc(referralRewards.createdAt));
}

/** Kinds of referral partner: businesses that meet your customers first. */
export const PARTNER_KINDS: [string, string][] = [
  ["realtor", "Realtor"], ["property_manager", "Property manager / landlord"], ["designer", "Interior designer / stager"],
  ["contractor", "Other trade (flooring, renovation…)"], ["supplier", "Paint or supply store"], ["other", "Other partner"],
];
export const partnerLabel = (k: string | null | undefined) => PARTNER_KINDS.find(([x]) => x === k)?.[1] ?? "Partner";

/** Partners with what they've sent you: requests, jobs won and their value. */
export async function partnerStats(businessId: string) {
  const rows = (await db.execute(sql`
    select c.id, c.first_name as "firstName", c.last_name as "lastName", c.partner_kind as kind, c.notes,
      count(l.id)::int as sent, count(l.id) filter (where l.stage = 'won')::int as won,
      coalesce(sum(l.estimated_value) filter (where l.stage = 'won'), 0)::bigint as value, max(l.created_at) as last
    from contacts c left join leads l on l.referred_by_id = c.id and l.is_test = false
    where c.business_id = ${businessId} and c.partner_kind is not null
    group by c.id order by count(l.id) filter (where l.stage = 'won') desc, count(l.id) desc, c.created_at desc limit 100`)) as unknown as { id: string; firstName: string; lastName: string; kind: string; notes: string | null; sent: number; won: number; value: number; last: Date | null }[];
  return rows.map((r) => ({ ...r, value: Number(r.value) }));
}
