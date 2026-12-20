import { randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, Lead, WalkOffer } from "@/db/schema";
import { businessTz, fmtDay, fmtTime } from "./calendar";
import { saveCrew } from "./staff";
import { notify } from "./alerts";
import { postTeamNote } from "./team-chat";

/*
 * The first step after a request comes in: the office offers a few walkthrough times and picks who walks it
 * (a worker or a third-party provider's crew card). The customer picks a time on /v/<token>; it's booked as
 * a site visit with that team, who then describe the job (the walkthrough questions) before anyone quotes.
 */

export const newOfferToken = () => randomBytes(16).toString("hex");

export const slotLabel = (s: { start: string; end: string }, tz: string) => `${fmtDay(new Date(s.start), tz)}, ${fmtTime(new Date(s.start), tz)} – ${fmtTime(new Date(s.end), tz)}`;

/** Times still open to pick (in the future), with their index in the offer. */
export const openSlots = (o: WalkOffer) => o.slots.map((s, i) => ({ ...s, i })).filter((s) => new Date(s.start) > new Date());

export async function offerByToken(token: string) {
  if (!/^[a-f0-9]{32}$/.test(token)) return null;
  const [row] = await db
    .select({ lead: schema.leads, b: schema.businesses, c: schema.contacts })
    .from(schema.leads)
    .innerJoin(schema.businesses, eq(schema.businesses.id, schema.leads.businessId))
    .innerJoin(schema.contacts, eq(schema.contacts.id, schema.leads.contactId))
    .where(sql`${schema.leads.walkOffer}->>'token' = ${token}`);
  return row?.lead.walkOffer ? { ...row, offer: row.lead.walkOffer } : null;
}

/** The customer picked a time: book it as a site visit with the chosen team and tell the office and the team. */
export async function bookPickedSlot(b: Business, lead: Lead, offer: WalkOffer, slot: number, who: string) {
  const s = offer.slots[slot];
  if (!s || new Date(s.start) <= new Date()) return { error: "That time has passed. Pick another one, or call us." };
  if (offer.picked) return { error: "A time is already booked for this walkthrough." };
  const tz = businessTz(b);
  // Claim the offer first so a double click can't book twice.
  const claimed = await db
    .update(schema.leads)
    .set({ walkOffer: { ...offer, picked: { at: new Date().toISOString(), slot, eventId: "" }, noneWork: undefined } })
    .where(and(eq(schema.leads.id, lead.id), sql`${schema.leads.walkOffer}->>'token' = ${offer.token}`, sql`${schema.leads.walkOffer}->'picked' is null`))
    .returning({ id: schema.leads.id });
  if (!claimed.length) return { error: "A time is already booked for this walkthrough." };
  const [ev] = await db
    .insert(schema.scheduleEvents)
    .values({ businessId: b.id, leadId: lead.id, contactId: lead.contactId, title: `Walkthrough – ${who}`, type: "site_visit", startsAt: new Date(s.start), endsAt: new Date(s.end), notes: offer.notes ?? null, createdById: offer.sentById })
    .returning({ id: schema.scheduleEvents.id });
  await db
    .update(schema.leads)
    .set({ walkOffer: { ...offer, picked: { at: new Date().toISOString(), slot, eventId: ev.id }, noneWork: undefined }, ...(lead.stage === "new" || lead.stage === "contacted" ? { stage: "site_visit" as const } : {}) })
    .where(eq(schema.leads.id, lead.id));
  if (offer.team.length) await saveCrew(b, ev.id, offer.team.map((staffId) => ({ staffId, role: null }))).catch(() => null);
  const when = slotLabel(s, tz);
  await postTeamNote(b.id, { jobId: null, leadId: lead.id }, `📅 ${who} picked a walkthrough time: ${when}. Walk it with them and fill in the job description before quoting.`);
  await notify(b, "booking", { title: `${who} booked a walkthrough`, detail: `${when}${lead.title ? ` · ${lead.title}` : ""}`, path: `/b/${b.slug}/leads/${lead.id}` });
  return { ok: when };
}
