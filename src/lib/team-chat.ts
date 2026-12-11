import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, User } from "@/db/schema";
import { crewWork, onWork } from "./field";
import { getSession, isCrew } from "./session";

const { teamMessages, teamReads, jobs, leads } = schema;

/* Team chat threads: "biz:<businessId>" (General), "lead:<leadId>" (a request and the job made from it) and "job:<jobId>" (a job with no request). */
export type Thread = {
  key: string;
  business: Business;
  jobId: string | null;
  leadId: string | null;
  title: string;
  number: string | null;
  last: { body: string; at: Date; userId: string | null; photo: boolean } | null;
  unread: boolean;
};

type Who = { user: User; businesses: Business[] };

export async function visibleThreads(s: Who, extra?: string | null): Promise<Thread[]> {
  const biz = s.businesses;
  if (!biz.length) return [];
  const bizIds = biz.map((b) => b.id);
  // Crew: the work they're scheduled on. Office: work that has a team conversation (plus the one being opened).
  let jobIds: string[];
  let leadIds: string[];
  if (isCrew(s.user)) ({ jobIds, leadIds } = await crewWork(s.user, biz));
  else {
    const rows = await db.selectDistinct({ jobId: teamMessages.jobId, leadId: teamMessages.leadId }).from(teamMessages).where(and(inArray(teamMessages.businessId, bizIds), sql`(${teamMessages.jobId} is not null or ${teamMessages.leadId} is not null)`));
    leadIds = rows.map((r) => r.leadId).filter((x): x is string => Boolean(x));
    jobIds = rows.filter((r) => !r.leadId).map((r) => r.jobId).filter((x): x is string => Boolean(x));
  }
  const [ek, eid] = (extra ?? "").split(":");
  if (ek === "lead" && eid && !leadIds.includes(eid)) leadIds.push(eid);
  if (ek === "job" && eid && !jobIds.includes(eid)) jobIds.push(eid);
  const leadRows = leadIds.length ? await db.select({ id: leads.id, title: leads.title, number: leads.number, businessId: leads.businessId }).from(leads).where(and(inArray(leads.id, leadIds), inArray(leads.businessId, bizIds))) : [];
  // A job's name is better than its request's title once there is a job.
  const jobOfLead = leadIds.length ? await db.select({ leadId: jobs.leadId, name: jobs.name }).from(jobs).where(inArray(jobs.leadId, leadIds)) : [];
  // Jobs made from a request use the request's thread.
  const jobRows = jobIds.length ? await db.select({ id: jobs.id, name: jobs.name, number: jobs.number, businessId: jobs.businessId, leadId: jobs.leadId }).from(jobs).where(and(inArray(jobs.id, jobIds), inArray(jobs.businessId, bizIds))) : [];
  const extraLeads = jobRows.filter((j) => j.leadId && !leadRows.some((l) => l.id === j.leadId)).map((j) => j.leadId!);
  if (extraLeads.length) leadRows.push(...(await db.select({ id: leads.id, title: leads.title, number: leads.number, businessId: leads.businessId }).from(leads).where(inArray(leads.id, extraLeads))));
  const lasts = (await db.execute(sql`
    SELECT DISTINCT ON (business_id, lead_id, job_id) business_id, lead_id, job_id, body, created_at, user_id, photo IS NOT NULL AS has_photo
    FROM team_messages WHERE business_id IN (${sql.join(bizIds.map((id) => sql`${id}`), sql`, `)})
    ORDER BY business_id, lead_id, job_id, created_at DESC`)) as unknown as { business_id: string; lead_id: string | null; job_id: string | null; body: string; created_at: string | Date; user_id: string | null; has_photo: boolean }[];
  const lastOf = new Map<string, Thread["last"]>();
  for (const r of lasts) {
    const key = r.lead_id ? `lead:${r.lead_id}` : r.job_id ? `job:${r.job_id}` : `biz:${r.business_id}`;
    const at = new Date(r.created_at);
    if (!lastOf.get(key) || lastOf.get(key)!.at < at) lastOf.set(key, { body: r.body, at, userId: r.user_id, photo: r.has_photo });
  }
  const reads = await db.select().from(teamReads).where(eq(teamReads.userId, s.user.id));
  const readAt = new Map(reads.map((r) => [r.thread, r.readAt.getTime()]));
  const since = s.user.createdAt.getTime();
  const mk = (key: string, business: Business, jobId: string | null, leadId: string | null, title: string, number: string | null): Thread => {
    const last = lastOf.get(key) ?? null;
    const unread = Boolean(last && last.userId !== s.user.id && last.at.getTime() > (readAt.get(key) ?? since));
    return { key, business, jobId, leadId, title, number, last, unread };
  };
  const bizOf = (id: string) => biz.find((b) => b.id === id);
  return [
    ...biz.map((b) => mk(`biz:${b.id}`, b, null, null, "General", null)),
    ...leadRows.filter((l) => bizOf(l.businessId)).map((l) => mk(`lead:${l.id}`, bizOf(l.businessId)!, null, l.id, jobOfLead.find((j) => j.leadId === l.id)?.name ?? l.title, l.number)),
    ...jobRows.filter((j) => !j.leadId && bizOf(j.businessId)).map((j) => mk(`job:${j.id}`, bizOf(j.businessId)!, j.id, null, j.name, j.number)),
  ];
}

/** Which business and work a thread key points at, if this person may use it. */
export async function threadAccess(s: Who, key: string): Promise<{ business: Business; jobId: string | null; leadId: string | null } | null> {
  const [kind, id] = key.split(":");
  if (!/^[0-9a-f-]{36}$/.test(id ?? "")) return null;
  if (kind === "biz") {
    const business = s.businesses.find((b) => b.id === id);
    return business ? { business, jobId: null, leadId: null } : null;
  }
  let businessId: string | undefined;
  let w: { jobId: string | null; leadId: string | null };
  if (kind === "lead") {
    const [l] = await db.select({ businessId: leads.businessId }).from(leads).where(eq(leads.id, id));
    businessId = l?.businessId;
    w = { jobId: null, leadId: id };
  } else if (kind === "job") {
    const [j] = await db.select({ businessId: jobs.businessId, leadId: jobs.leadId }).from(jobs).where(eq(jobs.id, id));
    if (j?.leadId) return threadAccess(s, `lead:${j.leadId}`); // the request's thread
    businessId = j?.businessId;
    w = { jobId: id, leadId: null };
  } else return null;
  const business = businessId ? s.businesses.find((b) => b.id === businessId) : undefined;
  if (!business) return null;
  if (isCrew(s.user) && !(await onWork(s.user, [business], w))) return null;
  return { business, ...w };
}

export async function threadMessages(businessId: string, w: { jobId: string | null; leadId: string | null }, limit = 200) {
  const rows = await db
    .select({ id: teamMessages.id, body: teamMessages.body, userId: teamMessages.userId, system: teamMessages.system, createdAt: teamMessages.createdAt, hasPhoto: sql<boolean>`${teamMessages.photo} is not null`, name: schema.users.name, role: schema.users.role })
    .from(teamMessages)
    .leftJoin(schema.users, eq(schema.users.id, teamMessages.userId))
    .where(
      and(
        eq(teamMessages.businessId, businessId),
        w.leadId ? eq(teamMessages.leadId, w.leadId) : isNull(teamMessages.leadId),
        w.leadId ? undefined : w.jobId ? eq(teamMessages.jobId, w.jobId) : isNull(teamMessages.jobId),
      ),
    )
    .orderBy(desc(teamMessages.createdAt))
    .limit(limit);
  return rows.reverse();
}

export async function markThreadRead(userId: string, key: string) {
  // An owner previewing someone ("View as") mustn't clear that person's unread messages.
  if ((await getSession())?.viewer) return;
  await db.insert(teamReads).values({ userId, thread: key, readAt: new Date() }).onConflictDoUpdate({ target: [teamReads.userId, teamReads.thread], set: { readAt: new Date() } });
}

/** Threads with something new from someone else (sidebar badge). */
export async function teamUnread(user: User, businesses: Business[]) {
  return (await visibleThreads({ user, businesses })).filter((t) => t.unread).length;
}

/**
 * Someone was put on a site visit or job: open (or continue) that work's team chat with a note from
 * Nucleus saying who's on it and when, so the crew and the office can talk about it there.
 */
export async function announceAssignment(e: { businessId: string; jobId: string | null; leadId: string | null; type: string; title: string; startsAt: Date }, names: string[], when: string, by?: string | null) {
  if (!names.length || (!e.jobId && !e.leadId)) return;
  let leadId = e.leadId;
  if (!leadId && e.jobId) [{ leadId } = { leadId: null }] = await db.select({ leadId: jobs.leadId }).from(jobs).where(eq(jobs.id, e.jobId));
  const what = e.type === "site_visit" ? "the site visit" : e.type === "job_work" ? "the work" : e.title;
  const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const body = `${who} ${names.length === 1 ? "was" : "were"} assigned to ${what} on ${when}${by ? ` by ${by}` : ""}. Use this chat for anything about this job.`;
  await db.insert(teamMessages).values({ businessId: e.businessId, jobId: e.jobId, leadId, system: true, body });
}

/** A note from Nucleus in a piece of work's team chat (e.g. "Sam signed off …", "Ana can't make it …"). */
export async function postTeamNote(businessId: string, w: { jobId: string | null; leadId: string | null }, body: string) {
  if (!w.jobId && !w.leadId) return;
  await db.insert(teamMessages).values({ businessId, jobId: w.jobId, leadId: w.leadId, system: true, body: body.slice(0, 2000) });
}
