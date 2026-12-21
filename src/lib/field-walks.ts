import { and, desc, eq, gte, inArray, isNull, lt, notExists, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, ContactCheck, User } from "@/db/schema";
import { canQuote } from "./job-scope";
import { myStaffIds } from "./field";

/*
 * Walkthroughs before quoting, for the field app: the site visits on requests (no job yet) from the
 * last two weeks and the next two, each with where it stands: to do, done but not written up, or
 * written up and ready to quote. Office users also see new requests nobody has booked a visit for.
 */

const { scheduleEvents, eventStaff, leads, contacts } = schema;
const EARLY = ["new", "contacted", "site_visit"] as const;

export type FieldWalk = {
  leadId: string;
  eventId: string;
  start: Date;
  business: Business;
  number: string | null;
  title: string;
  customer: string;
  address: string | null;
  state: "todo" | "write_up" | "walked" | "ready";
  check: ContactCheck | null;
};

/**
 * mine: only visits this person is booked on. crew: a crew member (or the owner previewing the crew
 * role) sees only visits someone is assigned to, never unassigned requests.
 */
export async function fieldWalks(s: { user: User; businesses: Business[] }, opts: { mine: boolean; crew: boolean }) {
  const biz = s.businesses;
  if (!biz.length) return { walks: [] as FieldWalk[], unbooked: [] };
  const ids = opts.mine ? await myStaffIds(s.user, biz) : [];
  if (opts.mine && !ids.length) return { walks: [], unbooked: [] };
  const now = Date.now();
  const rows = await db
    .select({ e: scheduleEvents, lead: leads, c: contacts })
    .from(scheduleEvents)
    .innerJoin(leads, eq(leads.id, scheduleEvents.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .where(
      and(
        inArray(scheduleEvents.businessId, biz.map((b) => b.id)),
        eq(scheduleEvents.type, "site_visit"),
        isNull(scheduleEvents.jobId),
        inArray(leads.stage, [...EARLY]),
        gte(scheduleEvents.startsAt, new Date(now - 14 * 864e5)),
        lt(scheduleEvents.startsAt, new Date(now + 15 * 864e5)),
        opts.mine
          ? inArray(scheduleEvents.id, db.select({ id: eventStaff.eventId }).from(eventStaff).where(inArray(eventStaff.staffId, ids)))
          : opts.crew
            ? inArray(scheduleEvents.id, db.select({ id: eventStaff.eventId }).from(eventStaff))
            : undefined,
      ),
    )
    .orderBy(scheduleEvents.startsAt);
  // One entry per request: its latest visit (a rebooked visit replaces the old one).
  const byLead = new Map<string, FieldWalk>();
  for (const { e, lead, c } of rows) {
    const walked = Boolean(lead.jobWalk && !lead.jobWalk.skipped);
    const state: FieldWalk["state"] = canQuote(lead.scope) ? "ready" : walked ? "walked" : e.endsAt.getTime() < now ? "write_up" : "todo";
    byLead.set(lead.id, {
      leadId: lead.id, eventId: e.id, start: e.startsAt, business: biz.find((b) => b.id === e.businessId)!, number: lead.number, title: lead.title,
      customer: [/^[+(\d]/.test(c.firstName) ? "" : c.firstName, c.lastName].filter(Boolean).join(" ") || "Customer",
      address: [lead.intake?.address || c.address, lead.intake?.city || c.city].filter(Boolean).join(", ") || null,
      state, check: lead.contactCheck ?? null,
    });
  }
  const walks = [...byLead.values()];

  // New requests with no visit, no walkthrough and no scope ready (the office books these).
  const unbooked = opts.mine || opts.crew
    ? []
    : await db
        .select({ id: leads.id, number: leads.number, title: leads.title, createdAt: leads.createdAt, businessId: leads.businessId, first: contacts.firstName, last: contacts.lastName, check: leads.contactCheck, scope: leads.scope })
        .from(leads)
        .innerJoin(contacts, eq(contacts.id, leads.contactId))
        .where(
          and(
            inArray(leads.businessId, biz.map((b) => b.id)),
            inArray(leads.stage, [...EARLY]),
            isNull(leads.jobWalk),
            gte(leads.createdAt, new Date(now - 30 * 864e5)),
            sql`coalesce(${leads.contactCheck}->>'status', '') <> 'denied'`,
            notExists(db.select({ id: scheduleEvents.id }).from(scheduleEvents).where(and(eq(scheduleEvents.leadId, leads.id), eq(scheduleEvents.type, "site_visit")))),
          ),
        )
        .orderBy(desc(leads.createdAt))
        .limit(25)
        .then((r) => r.filter((l) => !canQuote(l.scope)).slice(0, 10));
  return { walks, unbooked };
}
