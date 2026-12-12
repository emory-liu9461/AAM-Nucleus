import { and, asc, eq, gte, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db, schema } from "@/db";
import type { Business, Contact, Job, Lead, User } from "@/db/schema";
import { businessTz, localDay, occurrences } from "./calendar";
import { getSession, isCrew, requireSession } from "./session";
import { greetingName } from "./names";

/** An owner previewing the Crew role sees every crew’s work, since the preview isn’t on any one crew. */
export const crewPreview = async () => Boolean((await getSession())?.viewer);

const { scheduleEvents, eventStaff, staffMembers, jobs, leads, contacts } = schema;

type Who = { user: User; businesses: Business[]; viewer?: User };

/**
 * The crew-directory entries (Schedule → Crew) that are this person: matched by email, so adding
 * a worker on Team with the same email as on their crew card links the two.
 */
export async function myStaffIds(user: Pick<User, "email"> & { name?: string }, businesses: Pick<Business, "id">[]) {
  if (!businesses.length) return [];
  const email = user.email.trim().toLowerCase();
  const name = user.name?.trim().toLowerCase() ?? "";
  const rows = await db
    .select({ id: staffMembers.id })
    .from(staffMembers)
    .where(
      and(
        eq(staffMembers.active, true),
        inArray(staffMembers.businessId, businesses.map((b) => b.id)),
        or(
          sql`lower(trim(${staffMembers.email})) = ${email}`,
          // A card added before they had a login (no email) but with their name is them too.
          name ? sql`coalesce(trim(${staffMembers.email}), '') = '' and lower(trim(${staffMembers.name})) = ${name}` : undefined,
        ),
      ),
    );
  return rows.map((r) => r.id);
}

/** The team chat thread for a piece of work: a job made from a request continues the request's thread. */
export const workThread = (w: { jobId?: string | null; leadId?: string | null }) =>
  w.leadId ? `lead:${w.leadId}` : w.jobId ? `job:${w.jobId}` : null;

export type Visit = {
  eventId: string;
  day: string; // yyyy-mm-dd in the business's time zone
  start: Date;
  end: Date;
  type: string;
  title: string;
  notes: string | null;
  business: Business;
  work: { kind: "job" | "request"; id: string; number: string | null; name: string; status: string; address: string | null };
  leadId: string | null; // the request (for a job: the one it was made from)
  customer: { first: string; last: string; phone: string | null; address: string | null };
  crew: { name: string; role: string | null; mine: boolean; response: string | null }[];
};

/** Site visits and job work between two dates, one entry per working day. mine = only visits I'm on. */
export async function fieldVisits(s: Who, opts: { mine: boolean; from: Date; to: Date }): Promise<Visit[]> {
  const biz = s.businesses;
  if (!biz.length) return [];
  const mineIds = await myStaffIds(s.user, biz);
  if (opts.mine && !mineIds.length) return [];
  const rows = await db
    .select({ e: scheduleEvents, job: jobs, lead: leads, c: contacts })
    .from(scheduleEvents)
    .leftJoin(jobs, eq(jobs.id, scheduleEvents.jobId))
    .leftJoin(leads, eq(leads.id, scheduleEvents.leadId))
    .leftJoin(contacts, eq(contacts.id, sql`coalesce(${jobs.contactId}, ${leads.contactId}, ${scheduleEvents.contactId})`))
    .where(
      and(
        inArray(scheduleEvents.businessId, biz.map((b) => b.id)),
        or(isNotNull(scheduleEvents.jobId), isNotNull(scheduleEvents.leadId)),
        lt(scheduleEvents.startsAt, opts.to),
        gte(scheduleEvents.endsAt, opts.from),
      ),
    )
    .orderBy(asc(scheduleEvents.startsAt));
  const crewRows = rows.length
    ? await db
        .select({ eventId: eventStaff.eventId, staffId: eventStaff.staffId, role: eventStaff.role, response: eventStaff.response, name: staffMembers.name })
        .from(eventStaff)
        .innerJoin(staffMembers, eq(staffMembers.id, eventStaff.staffId))
        .where(inArray(eventStaff.eventId, rows.map((r) => r.e.id)))
    : [];
  const out: Visit[] = [];
  for (const { e, job, lead, c } of rows) {
    const crew = crewRows.filter((r) => r.eventId === e.id).map((r) => ({ name: r.name, role: r.role, mine: mineIds.includes(r.staffId), response: r.response }));
    const b = biz.find((x) => x.id === e.businessId)!;
    const custAddress = c ? [c.address, c.city].filter(Boolean).join(", ") || null : null;
    const work: Visit["work"] = job
      ? { kind: "job", id: job.id, number: job.number, name: job.name, status: job.status, address: job.address ?? custAddress }
      : { kind: "request", id: lead!.id, number: lead!.number, name: lead!.title, status: lead!.stage, address: custAddress };
    const tz = businessTz(b);
    for (const o of occurrences(e, tz)) {
      if (o.end < opts.from || o.start >= opts.to) continue;
      out.push({
        eventId: e.id, day: o.day, start: o.start, end: o.end, type: e.type, title: e.title, notes: e.notes, business: b, work, crew,
        leadId: job?.leadId ?? lead?.id ?? null,
        customer: { first: c?.firstName ?? "", last: c?.lastName ?? "", phone: c?.phone ?? null, address: custAddress },
      });
    }
  }
  // The same block for several people (two painters' prep at 7:00) is one entry with the whole team.
  const merged: Visit[] = [];
  const byKey = new Map<string, Visit>();
  for (const v of out.sort((a, b) => a.start.getTime() - b.start.getTime())) {
    const key = [v.day, v.work.id, v.type, v.title, v.start.getTime(), v.end.getTime()].join("|");
    const had = byKey.get(key);
    if (had) {
      for (const c of v.crew) if (!had.crew.some((x) => x.name === c.name && x.mine === c.mine)) had.crew.push(c);
      continue;
    }
    const copy = { ...v, crew: [...v.crew] };
    byKey.set(key, copy);
    merged.push(copy);
  }
  return opts.mine ? merged.filter((v) => v.crew.some((x) => x.mine)) : merged;
}

/**
 * Is this person scheduled on this work? A request counts its site visits and the work on the job
 * made from it; a job counts its own work (and its request's site visits).
 */
export async function onWork(user: Pick<User, "email" | "id" | "name">, businesses: Pick<Business, "id">[], w: { jobId?: string | null; leadId?: string | null }) {
  if (!w.jobId && !w.leadId) return false;
  if (await crewPreview()) return true;
  // The job's manager (e.g. a crew lead) can always open it.
  const [managed] = await db
    .select({ id: jobs.id })
    .from(jobs)
    .where(and(managedBy(user.id), inArray(jobs.businessId, businesses.map((b) => b.id)), or(...[w.jobId ? eq(jobs.id, w.jobId) : undefined, w.leadId ? eq(jobs.leadId, w.leadId) : undefined].filter(Boolean))))
    .limit(1);
  if (managed) return true;
  const ids = await myStaffIds(user, businesses);
  if (!ids.length) return false;
  const match = [
    w.jobId ? eq(scheduleEvents.jobId, w.jobId) : undefined,
    w.leadId ? eq(scheduleEvents.leadId, w.leadId) : undefined,
    w.leadId ? sql`${scheduleEvents.jobId} in (select id from jobs where lead_id = ${w.leadId})` : undefined,
  ].filter(Boolean);
  const [row] = await db
    .select({ id: scheduleEvents.id })
    .from(scheduleEvents)
    .innerJoin(eventStaff, eq(eventStaff.eventId, scheduleEvents.id))
    .where(and(inArray(eventStaff.staffId, ids), or(...match)))
    .limit(1);
  return Boolean(row);
}

/** For the field app's existing job actions (progress, on my way, photos). */
export async function onJob(user: Pick<User, "email" | "id" | "name">, businesses: Pick<Business, "id">[], jobId: string) {
  const [j] = await db.select({ leadId: jobs.leadId }).from(jobs).where(eq(jobs.id, jobId));
  return onWork(user, businesses, { jobId, leadId: j?.leadId });
}

/** The work field crew are scheduled on: request ids and job ids. */
export async function crewWork(user: Pick<User, "email" | "id" | "name">, businesses: Pick<Business, "id">[]) {
  const all = await crewPreview();
  const ids = all ? [] : await myStaffIds(user, businesses);
  if (!businesses.length) return { jobIds: [] as string[], leadIds: [] as string[] };
  // Jobs this person manages count as theirs too.
  const managed = all ? [] : await db.select({ id: jobs.id, leadId: jobs.leadId }).from(jobs).where(and(managedBy(user.id), inArray(jobs.businessId, businesses.map((b) => b.id))));
  if (!all && !ids.length) return { jobIds: managed.map((m) => m.id), leadIds: managed.map((m) => m.leadId).filter((x): x is string => Boolean(x)) };
  const rows = await db
    .selectDistinct({ jobId: scheduleEvents.jobId, leadId: scheduleEvents.leadId, jobLead: jobs.leadId })
    .from(scheduleEvents)
    .innerJoin(eventStaff, eq(eventStaff.eventId, scheduleEvents.id))
    .leftJoin(jobs, eq(jobs.id, scheduleEvents.jobId))
    .where(all ? inArray(scheduleEvents.businessId, businesses.map((b) => b.id)) : inArray(eventStaff.staffId, ids));
  const jobIds = [...new Set([...rows.map((r) => r.jobId), ...managed.map((m) => m.id)].filter((x): x is string => Boolean(x)))];
  const leadIds = [...new Set([...rows.flatMap((r) => [r.leadId, r.jobLead]), ...managed.map((m) => m.leadId)].filter((x): x is string => Boolean(x)))];
  return { jobIds, leadIds };
}

export type FieldWork = Who & {
  business: Business;
  contact: Contact;
  job: Job | null; // set when it's a job
  lead: Lead | null; // the request (for a job: the one it was made from, if any)
  thread: string;
};

/** A job or request this person may work on: the office any in their businesses, crew only work they're on. */
export async function resolveWork(s: Who, id: string): Promise<Omit<FieldWork, keyof Who> | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  let [j] = await db.select().from(jobs).where(eq(jobs.id, id));
  const [l] = j ? (j.leadId ? await db.select().from(leads).where(eq(leads.id, j.leadId)) : []) : await db.select().from(leads).where(eq(leads.id, id));
  // Opened by its request (e.g. from a site visit) after the quote was accepted: bring the job along.
  if (!j && l) [j] = await db.select().from(jobs).where(eq(jobs.leadId, l.id)).orderBy(asc(jobs.createdAt)).limit(1);
  const businessId = j?.businessId ?? l?.businessId;
  const business = businessId ? s.businesses.find((b) => b.id === businessId) : undefined;
  if (!business) return null;
  const lead = l ?? null;
  if (isCrew(s.user) && !(await onWork(s.user, [business], { jobId: j?.id, leadId: lead?.id }))) return null;
  const [contact] = await db.select().from(contacts).where(eq(contacts.id, (j?.contactId ?? lead?.contactId)!));
  if (!contact) return null;
  return { business, contact, job: j ?? null, lead, thread: workThread({ jobId: j?.id, leadId: lead?.id })! };
}

/** A job or request opened in the field app (404 if this person can't see it). */
export async function fieldWork(id: string): Promise<FieldWork> {
  const s = await requireSession();
  const w = await resolveWork(s, id);
  if (!w) notFound();
  return { ...s, ...w };
}

/** Today's date in a time zone, as yyyy-mm-dd. */
export const todayIn = (tz: string) => localDay(new Date(), tz);

/** The customer's first name for a greeting, or "there" when we only have their number as a name. */
export const greetName = (c: Pick<Contact, "firstName">) => greetingName(c);

/** Who may change a job's plan (schedule, timing, checklist, instructions): the office, or the job's manager. */
/** Everyone who runs a job (older jobs only have managerId). */
export const managersOf = (job: Pick<Job, "managerId" | "managerIds">) => (job.managerIds?.length ? job.managerIds : job.managerId ? [job.managerId] : []);
/** Jobs a user manages, for queries. */
export const managedBy = (userId: string) => sql`${userId}::uuid = any(${jobs.managerIds})`;
export const canPlan = (user: Pick<User, "id" | "role">, job: Pick<Job, "managerId" | "managerIds">) => !isCrew(user) || managersOf(job).includes(user.id);

/** For actions that change a job's plan: the office, or a crew member who manages this job. */
export async function requirePlanner(slug: string, jobId: string) {
  const s = await requireSession();
  const business = s.businesses.find((b) => b.slug === slug);
  if (!business || !/^[0-9a-f-]{36}$/.test(jobId)) notFound();
  const [job] = await db.select().from(jobs).where(and(eq(jobs.id, jobId), eq(jobs.businessId, business.id)));
  if (!job) notFound();
  if (!canPlan(s.user, job)) throw new Error("Only the office or this job's manager can change its plan.");
  return { ...s, business, job };
}
