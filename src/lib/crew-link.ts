import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Role } from "@/db/schema";

/*
 * A login is "on the crew" when it has an active crew card (Schedule -> Crew) with the same
 * email: that's what lets someone be put on site visits and jobs, and what the field app and
 * job chats key on. So any role can also be crew: an owner, a manager or a staff member who
 * also works in the field just gets crew cards. Crew-role logins always have them.
 */

const { staffMembers, businesses } = schema;
const sameEmail = (email: string) => sql`lower(trim(${staffMembers.email})) = ${email.trim().toLowerCase()}`;

/** Lowercased emails that have at least one active crew card. */
export async function emailsOnCrew(): Promise<Set<string>> {
  const rows = await db.selectDistinct({ e: sql<string>`lower(${staffMembers.email})` }).from(staffMembers).where(and(eq(staffMembers.active, true), sql`${staffMembers.email} is not null`));
  return new Set(rows.map((r) => r.e));
}

/**
 * Give a login crew cards in the businesses they can access (reactivating old ones, so phone,
 * title and calendar link are kept), and switch off cards elsewhere; or switch them all off.
 */
export async function syncCrewCards(u: { name: string; email: string; role: Role }, onCrew: boolean, businessIds: string[]) {
  const on = onCrew || u.role === "crew" || u.role === "provider";
  const ids = !on
    ? []
    : u.role === "owner"
      ? (await db.select({ id: businesses.id }).from(businesses).where(eq(businesses.archived, false))).map((b) => b.id)
      : businessIds;
  // Off everywhere they shouldn't be.
  await db
    .update(staffMembers)
    .set({ active: false })
    .where(and(sameEmail(u.email), eq(staffMembers.active, true), ids.length ? notInArray(staffMembers.businessId, ids) : undefined));
  if (!ids.length) return;
  const existing = await db.select({ id: staffMembers.id, businessId: staffMembers.businessId }).from(staffMembers).where(and(sameEmail(u.email), inArray(staffMembers.businessId, ids)));
  const have = new Set(existing.map((r) => r.businessId));
  if (existing.length) await db.update(staffMembers).set({ active: true }).where(inArray(staffMembers.id, existing.map((r) => r.id)));
  let missing = ids.filter((id) => !have.has(id));
  // A card already made for them before they had a login (same name, no email): give it the email
  // rather than making a second card, so the visits and jobs it's booked on show as theirs.
  if (missing.length) {
    const named = await db
      .select({ id: staffMembers.id, businessId: staffMembers.businessId })
      .from(staffMembers)
      .where(and(inArray(staffMembers.businessId, missing), sql`coalesce(trim(${staffMembers.email}), '') = ''`, sql`lower(trim(${staffMembers.name})) = ${u.name.trim().toLowerCase()}`));
    const adopt = [...new Map(named.map((r) => [r.businessId, r.id])).values()];
    if (adopt.length) await db.update(staffMembers).set({ email: u.email, active: true }).where(inArray(staffMembers.id, adopt));
    missing = missing.filter((id) => !named.some((r) => r.businessId === id));
  }
  if (missing.length) await db.insert(staffMembers).values(missing.map((businessId) => ({ businessId, name: u.name, email: u.email, title: u.role === "crew" ? "Crew" : u.role === "provider" ? "Third party" : null })));
}
