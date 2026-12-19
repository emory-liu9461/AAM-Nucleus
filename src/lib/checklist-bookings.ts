import { and, eq, gt, inArray, lt, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import type { ChecklistItem } from "@/db/schema";
import { addDays, atLocal, businessTz, localDay, localTime, occurrences } from "./calendar";
import { crewOf, itemCrew, workCrewIds } from "./checklist";
import { cancelCrewInvites, saveCrew } from "./staff";
import { syncJobDates } from "./jobs";

/*
 * The checklist is the crew's schedule: an item with a time (from and to) books its crew (the people
 * picked, or else everyone on the job's work except anyone unticked) for that time, every day it covers. Overlapping items for the same person are booked
 * once. Prep and travel items with nobody picked by hand go to whoever works on the job that day,
 * except anyone a manager unticked.
 * Bookings made here are marked fromChecklist and kept in step with the list.
 */

const { scheduleEvents: events, eventStaff, jobChecklistItems: items, staffMembers } = schema;
type Kind = "job_work" | "prep" | "travel" | "materials";

/** What kind of crew time an item is. */
export function itemKind(i: Pick<ChecklistItem, "label" | "section">): Kind {
  // Scope items are the work itself, on site ("Prep: fill holes and sand" is painting prep, not loading the truck).
  if (i.section === "Scope") return "job_work";
  if (/^\s*(prep\b|load\b|prep\s*\/)/i.test(i.label)) return "prep";
  if (/^\s*travel\b/i.test(i.label)) return "travel";
  if (/^\s*(order|pick ?up)\b.*material|^\s*material pick ?up/i.test(i.label)) return "materials";
  return "job_work";
}

/** A prep item that also covers the drive ("Prep and travel"): it runs until the crew arrives. */
export const withTravel = (i: Pick<ChecklistItem, "label" | "section">) => itemKind(i) === "prep" && /\btravel\b/i.test(i.label);

const mins = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3);
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

type Block = { staffId: string; kind: Kind; day: string; from: number; to: number; title: string; notes: string | null };

/** The bookings the checklist asks for. */
export function wantedBlocks(list: ChecklistItem[], workCrew: string[] = []): Block[] {
  type Span = { from: number; to: number; title: string; notes: string | null };
  const per = new Map<string, Span[]>(); // staff|kind|day → spans
  const add = (staffId: string, kind: Kind, day: string, s: Span) => {
    const k = `${staffId}|${kind}|${day}`;
    per.set(k, [...(per.get(k) ?? []), s]);
  };
  const timed = list.filter((i) => i.startDate && i.startTime && i.endTime && mins(i.endTime) > mins(i.startTime));
  const days = (i: ChecklistItem) => {
    const out: string[] = [];
    for (let d = i.startDate!; d <= (i.dueDate ?? i.startDate!) && out.length < 120; d = addDays(d, 1)) out.push(d);
    return out;
  };
  // Work first, so prep and travel with nobody ticked can follow the day's crew.
  const workers = new Map<string, Set<string>>(); // day → staff on site
  for (const i of timed.filter((x) => itemKind(x) === "job_work"))
    for (const d of days(i))
      for (const s of itemCrew(i, workCrew)) {
        add(s, "job_work", d, { from: mins(i.startTime!), to: mins(i.endTime!), title: i.label, notes: i.detail });
        workers.set(d, (workers.get(d) ?? new Set()).add(s));
      }
  for (const i of timed.filter((x) => itemKind(x) !== "job_work")) {
    const kind = itemKind(i);
    for (const d of days(i)) {
      const out = new Set(i.excludedIds ?? []);
      const crew = crewOf(i).length ? crewOf(i) : kind === "materials" ? [] : [...(workers.get(d) ?? [])].filter((s) => !out.has(s));
      for (const s of crew) add(s, kind, d, { from: mins(i.startTime!), to: mins(i.endTime!), title: i.label, notes: i.detail });
    }
  }
  const out: Block[] = [];
  for (const [k, spans] of per) {
    const [staffId, kind, day] = k.split("|") as [string, Kind, string];
    spans.sort((a, z) => a.from - z.from);
    let cur: Span | null = null;
    for (const s of spans) {
      if (cur && s.from <= cur.to) {
        if (s.to > cur.to) cur.to = s.to;
      } else {
        if (cur) out.push({ staffId, kind, day, ...cur });
        cur = { ...s };
      }
    }
    if (cur) out.push({ staffId, kind, day, ...cur });
  }
  return out;
}

/**
 * Book the crew from the checklist: add what's new, cancel what's gone (with calendar updates).
 * Returns warnings for people also booked elsewhere at those times.
 */
export async function syncChecklistBookings(jobId: string, opts: { userId?: string | null; skipDates?: boolean } = {}) {
  const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
  if (!job) return { added: 0, removed: 0, clashes: [] as string[] };
  const [b] = await db.select().from(schema.businesses).where(eq(schema.businesses.id, job.businessId));
  const tz = businessTz(b);
  const list = await db.select().from(items).where(eq(items.jobId, jobId));
  const staffOk = new Set((await db.select({ id: staffMembers.id }).from(staffMembers).where(eq(staffMembers.businessId, b.id))).map((r) => r.id));
  const want = wantedBlocks(list, await workCrewIds(jobId)).filter((w) => staffOk.has(w.staffId));
  const key = (staffId: string, kind: string, start: Date, end: Date) => `${staffId}|${kind}|${start.toISOString()}|${end.toISOString()}`;
  const wantKeys = new Map(want.map((w) => [key(w.staffId, w.kind, atLocal(w.day, hm(w.from), tz), atLocal(w.day, hm(w.to), tz)), w]));

  const have = await db
    .select({ e: events, staffId: eventStaff.staffId })
    .from(events)
    .leftJoin(eventStaff, eq(eventStaff.eventId, events.id))
    .where(and(eq(events.jobId, jobId), eq(events.fromChecklist, true)));
  const haveKeys = new Set<string>();
  let removed = 0;
  for (const h of have) {
    const k = h.staffId ? key(h.staffId, h.e.type, h.e.startsAt, h.e.endsAt) : "";
    const w = wantKeys.get(k);
    if (w && !haveKeys.has(k)) {
      haveKeys.add(k);
      if (h.e.title !== w.title.slice(0, 200) || h.e.notes !== w.notes) await db.update(events).set({ title: w.title.slice(0, 200), notes: w.notes }).where(eq(events.id, h.e.id));
      continue;
    }
    await cancelCrewInvites(b, h.e.id);
    await db.delete(events).where(eq(events.id, h.e.id));
    removed++;
  }
  let added = 0;
  const clashes: string[] = [];
  const names = new Map((await db.select({ id: staffMembers.id, name: staffMembers.name }).from(staffMembers).where(eq(staffMembers.businessId, b.id))).map((r) => [r.id, r.name]));
  for (const [k, w] of wantKeys) {
    if (haveKeys.has(k)) continue;
    const startsAt = atLocal(w.day, hm(w.from), tz);
    const endsAt = atLocal(w.day, hm(w.to), tz);
    const [ev] = await db
      .insert(events)
      .values({ businessId: b.id, jobId, contactId: job.contactId, title: w.title.slice(0, 200), type: w.kind, startsAt, endsAt, days: 1, notes: w.notes, createdById: opts.userId ?? null, fromChecklist: true })
      .returning({ id: events.id });
    await saveCrew(b, ev.id, [{ staffId: w.staffId, role: null }]);
    added++;
    const other = await db
      .select({ title: events.title })
      .from(eventStaff)
      .innerJoin(events, eq(events.id, eventStaff.eventId))
      .where(and(eq(eventStaff.staffId, w.staffId), ne(events.jobId, jobId), lt(events.startsAt, endsAt), gt(events.endsAt, startsAt)))
      .limit(1);
    if (other.length) clashes.push(`${names.get(w.staffId) ?? "Someone"} is also booked on “${other[0].title}” ${w.day} ${localTime(startsAt, tz)}–${localTime(endsAt, tz)}`);
  }
  if ((added || removed) && !opts.skipDates) await syncJobDates(b, jobId);
  return { added, removed, clashes };
}

/** A one-line summary for the person who saved: what changed in the crew's bookings. */
export function bookingNote(r: { added: number; removed: number; clashes: string[] }) {
  const parts = [];
  if (r.added || r.removed) parts.push(`Crew bookings updated (${[r.added && `${r.added} added`, r.removed && `${r.removed} removed`].filter(Boolean).join(", ")}); calendars sent.`);
  if (r.clashes.length) parts.push(`Heads up: ${r.clashes.slice(0, 3).join("; ")}${r.clashes.length > 3 ? ` and ${r.clashes.length - 3} more` : ""}.`);
  return parts.join(" ");
}

/** Each person's crew hours on site for the job (all bookings), for the tally. */
export async function crewHoursByPerson(jobId: string, tz: string) {
  const rows = await db
    .select({ staffId: eventStaff.staffId, e: events })
    .from(eventStaff)
    .innerJoin(events, eq(events.id, eventStaff.eventId))
    .where(and(eq(events.jobId, jobId), eq(events.type, "job_work")));
  const by = new Map<string, number>();
  for (const r of rows) for (const o of occurrences(r.e, tz)) by.set(r.staffId, (by.get(r.staffId) ?? 0) + (o.end.getTime() - o.start.getTime()) / 36e5);
  return by;
}

/** Days in a job window that a person already works on this job. */
export async function workedDays(jobId: string, tz: string) {
  const rows = await db
    .select({ staffId: eventStaff.staffId, startsAt: events.startsAt })
    .from(eventStaff)
    .innerJoin(events, eq(events.id, eventStaff.eventId))
    .where(and(eq(events.jobId, jobId), inArray(events.type, ["job_work"])));
  return new Set(rows.map((r) => `${r.staffId}|${localDay(r.startsAt, tz)}`));
}

export type CrewReply = { days: number; yes: number; no: { day: string; note: string | null }[] };

/** How each person answered their upcoming days on this job (from today): confirmed, can't make it, or no answer yet. */
export async function crewReplies(jobId: string, tz: string) {
  const today = localDay(new Date(), tz);
  const rows = await db
    .select({ staffId: eventStaff.staffId, response: eventStaff.response, note: eventStaff.responseNote, startsAt: events.startsAt })
    .from(eventStaff)
    .innerJoin(events, eq(events.id, eventStaff.eventId))
    .where(and(eq(events.jobId, jobId), gt(events.endsAt, new Date(Date.now() - 12 * 3600e3))));
  // Per person and day: a "no" on any booking that day wins; "yes" only when every booking is confirmed.
  const days = new Map<string, Map<string, { yes: boolean; no: string | null | undefined }>>();
  for (const r of rows) {
    const d = localDay(r.startsAt, tz);
    if (d < today) continue;
    const m = days.get(r.staffId) ?? new Map();
    const cur = m.get(d) ?? { yes: true, no: undefined };
    if (r.response !== "yes") cur.yes = false;
    if (r.response === "no") cur.no = r.note ?? cur.no ?? null;
    m.set(d, cur);
    days.set(r.staffId, m);
  }
  const out = new Map<string, CrewReply>();
  for (const [id, m] of days) {
    const list = [...m].sort(([a], [b]) => a.localeCompare(b));
    out.set(id, { days: list.length, yes: list.filter(([, v]) => v.yes).length, no: list.filter(([, v]) => v.no !== undefined).map(([day, v]) => ({ day, note: v.no ?? null })) });
  }
  return out;
}
