import { and, asc, eq, ilike, inArray, ne, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, Contact } from "@/db/schema";
import { realName, refreshJobNames } from "./names";
import { prettyPhone } from "./twilio";

/*
 * Someone who texts or calls in is saved under their number. Often they're a past customer
 * already on file, sometimes under a slightly different number format or in another of your
 * businesses. These helpers find that customer and fold the new record into theirs, so the
 * request, texts and calls all sit on one customer with their real name.
 */

const { contacts } = schema;

export const phoneDigits = (p: string | null | undefined) => (p ?? "").replace(/\D/g, "").slice(-10);
const digitsSql = sql`right(regexp_replace(coalesce(${contacts.phone}, ''), '\\D', '', 'g'), 10)`;
const named = (c: Contact) => !!realName(c.firstName);

export type Match = { contact: Contact; business: Pick<Business, "id" | "name" | "slug">; why: string };

/**
 * Past customers (with a real name) who share this contact's phone number or email, here first and
 * then in your other businesses. Oldest first: the original record is the one to keep.
 */
export async function pastMatches(c: Contact, businesses: Pick<Business, "id" | "name" | "slug">[]): Promise<Match[]> {
  const digits = phoneDigits(c.phone);
  const email = c.email?.trim().toLowerCase();
  if (digits.length < 10 && !email) return [];
  const ids = businesses.map((x) => x.id);
  if (!ids.length) return [];
  const rows = await db
    .select()
    .from(contacts)
    .where(and(inArray(contacts.businessId, ids), ne(contacts.id, c.id), or(digits.length === 10 ? sql`${digitsSql} = ${digits}` : sql`false`, email ? sql`lower(${contacts.email}) = ${email}` : sql`false`)))
    .orderBy(asc(contacts.createdAt))
    .limit(20);
  return rows
    .filter(named)
    .map((m) => ({ contact: m, business: businesses.find((x) => x.id === m.businessId)!, why: digits.length === 10 && phoneDigits(m.phone) === digits ? "same phone number" : "same email" }))
    .sort((a, b) => Number(b.business.id === c.businessId) - Number(a.business.id === c.businessId));
}

/** Customers in this business matching a name, phone or email search (for linking by hand). */
export async function searchCustomers(businessId: string, q: string, excludeId: string) {
  const t = q.trim().slice(0, 80);
  if (t.length < 2) return [];
  const like = `%${t.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
  const d = t.replace(/\D/g, "");
  const rows = await db
    .select()
    .from(contacts)
    .where(and(eq(contacts.businessId, businessId), ne(contacts.id, excludeId),
      or(ilike(contacts.firstName, like), ilike(contacts.lastName, like), sql`(${contacts.firstName} || ' ' || ${contacts.lastName}) ilike ${like}`, ilike(contacts.email, like), d.length >= 4 ? sql`regexp_replace(coalesce(${contacts.phone}, ''), '\\D', '', 'g') like ${`%${d}%`}` : sql`false`)))
    .orderBy(asc(contacts.firstName))
    .limit(12);
  return rows.filter(named);
}

/**
 * Fold `fromId` (the number-only record) into `intoId` (the past customer), both in business `b`.
 * Everything on the new record moves over, missing details are filled in, and the new record goes.
 */
export async function mergeContacts(businessId: string, fromId: string, intoId: string) {
  if (fromId === intoId) return;
  await db.transaction(async (tx) => {
    const [from] = await tx.select().from(contacts).where(and(eq(contacts.id, fromId), eq(contacts.businessId, businessId)));
    const [into] = await tx.select().from(contacts).where(and(eq(contacts.id, intoId), eq(contacts.businessId, businessId)));
    if (!from || !into) throw new Error("Customer not found.");
    for (const t of [schema.leads, schema.jobs, schema.invoices, schema.quotes, schema.reviewRequests, schema.scheduleEvents, schema.calls, schema.inboxMessages, schema.chatConversations]) {
      await tx.update(t).set({ contactId: intoId } as never).where(eq(t.contactId, fromId));
    }
    // They reach you on the newer number now; keep the old one in the notes.
    const newPhone = from.phone && phoneDigits(from.phone) !== phoneDigits(into.phone) ? from.phone : null;
    const notes = [into.notes, newPhone && into.phone ? `Previous number: ${prettyPhone(into.phone)}` : null, from.notes].filter(Boolean).join("\n") || null;
    await tx
      .update(contacts)
      .set({
        ...(newPhone ? { phone: newPhone } : {}),
        email: into.email || from.email,
        address: into.address || from.address,
        city: into.city || from.city,
        state: into.state || from.state,
        zip: into.zip || from.zip,
        notes,
        smsOptOut: into.smsOptOut || from.smsOptOut,
        marketingConsentAt: into.marketingConsentAt ?? from.marketingConsentAt,
        ...(!named(into) && named(from) ? { firstName: from.firstName, lastName: from.lastName } : {}),
      })
      .where(eq(contacts.id, intoId));
    await tx.delete(contacts).where(eq(contacts.id, fromId));
  });
  await refreshJobNames(intoId);
}

/** Copy a customer's name (and any missing details) from their record in another business. */
export async function copyIdentity(into: Contact, from: Contact) {
  await db
    .update(contacts)
    .set({ firstName: from.firstName, lastName: from.lastName, email: into.email || from.email, address: into.address || from.address, city: into.city || from.city, state: into.state || from.state, zip: into.zip || from.zip })
    .where(eq(contacts.id, into.id));
  await refreshJobNames(into.id);
}

/**
 * Go through every number-only customer in business `b` and match them to past customers:
 * merge with the same person here, or take their name from another of your businesses.
 * Only exact phone/email matches to one person are used; anything ambiguous is left for you.
 */
export async function matchAllPast(b: Pick<Business, "id">, businesses: Pick<Business, "id" | "name" | "slug">[]) {
  const all = await db.select().from(contacts).where(eq(contacts.businessId, b.id));
  let merged = 0;
  let named_ = 0;
  for (const c of all.filter((x) => !named(x))) {
    const matches = await pastMatches(c, businesses);
    const people = new Set(matches.map((m) => `${realName(m.contact.firstName).toLowerCase()} ${realName(m.contact.lastName).toLowerCase()}`));
    if (!matches.length || people.size !== 1) continue;
    const here = matches.find((m) => m.business.id === b.id);
    if (here) {
      await mergeContacts(b.id, c.id, here.contact.id);
      merged++;
    } else {
      await copyIdentity(c, matches[0].contact);
      named_++;
    }
  }
  // Tidy job names for everyone with a name now ("Text message – (647) 786-8803" → "Painting job – Lee").
  for (const c of await db.select({ id: contacts.id }).from(contacts).where(eq(contacts.businessId, b.id))) await refreshJobNames(c.id);
  return { merged, named: named_, left: all.filter((x) => !named(x)).length - merged - named_ };
}

/** For a brand-new number-only contact: the name this number has in another of your businesses. */
export async function nameFromOtherBusinesses(phone: string, businessId: string) {
  const digits = phoneDigits(phone);
  if (digits.length !== 10) return null;
  const rows = await db.select().from(contacts).where(and(ne(contacts.businessId, businessId), sql`${digitsSql} = ${digits}`)).orderBy(asc(contacts.createdAt)).limit(10);
  const people = rows.filter(named);
  const distinct = new Set(people.map((p) => `${p.firstName} ${p.lastName}`.toLowerCase()));
  return distinct.size === 1 ? people[0] : null;
}
