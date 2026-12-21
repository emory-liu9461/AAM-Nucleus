import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, Lead, LeadHints } from "@/db/schema";

/*
 * Two kinds of suggestion on requests (leads):
 *  - Possible duplicate: the same customer has another open request made within DUP_DAYS (e.g. a website form
 *    and then a text about the same job). The team can merge them or say they're different.
 *  - Several jobs: the AI read more than one separate job into one request (e.g. a repaint and a fence). The
 *    team can split it into one request per job, or say it's one job.
 */

export const DUP_DAYS = 14;
const OPEN = (stage: string) => stage !== "won" && stage !== "lost";

type Row = Pick<Lead, "id" | "contactId" | "stage" | "createdAt" | "number" | "title" | "hints">;

/** Split off one another (or from the same request) on purpose: not duplicates. */
const splitApart = (a: Row, o: Row) =>
  (a.hints?.splitFrom && (a.hints.splitFrom === o.number || a.hints.splitFrom === o.hints?.splitFrom)) || (o.hints?.splitFrom && o.hints.splitFrom === a.number);

/** For each open request, the other open requests of the same customer that may be the same job. */
export function duplicatesAmong(rows: Row[]) {
  const out = new Map<string, Row[]>();
  const open = rows.filter((r) => OPEN(r.stage));
  for (const a of open) {
    const dups = open.filter((o) =>
      o.id !== a.id &&
      o.contactId === a.contactId &&
      Math.abs(o.createdAt.getTime() - a.createdAt.getTime()) <= DUP_DAYS * 864e5 &&
      !a.hints?.notDuplicates?.includes(o.id) &&
      !o.hints?.notDuplicates?.includes(a.id) &&
      !splitApart(a, o),
    );
    if (dups.length) out.set(a.id, dups);
  }
  return out;
}

/** The open requests of a business, with their possible duplicates. */
export async function businessDuplicates(businessId: string) {
  const rows = await db
    .select({ id: schema.leads.id, contactId: schema.leads.contactId, stage: schema.leads.stage, createdAt: schema.leads.createdAt, number: schema.leads.number, title: schema.leads.title, hints: schema.leads.hints })
    .from(schema.leads)
    .where(and(eq(schema.leads.businessId, businessId), sql`${schema.leads.stage} not in ('won','lost')`));
  return duplicatesAmong(rows);
}

/** The "several jobs" suggestion still waiting for an answer, or null. */
export const jobsToSplit = (l: Pick<Lead, "hints" | "stage">) =>
  OPEN(l.stage) && !l.hints?.jobsDismissed && (l.hints?.jobs?.length ?? 0) > 1 ? l.hints!.jobs! : null;

/** Save what the AI found: several jobs (kept until someone answers), or nothing to suggest. */
export async function noteJobs(leadId: string, jobs: string[]) {
  const list = [...new Set(jobs.map((j) => j.trim().slice(0, 80)).filter(Boolean))].slice(0, 4);
  const [l] = await db.select({ hints: schema.leads.hints }).from(schema.leads).where(eq(schema.leads.id, leadId));
  if (!l || l.hints?.jobsDismissed) return;
  await db.update(schema.leads).set({ hints: { ...l.hints, jobs: list.length > 1 ? list : undefined, jobsAt: new Date().toISOString() } }).where(eq(schema.leads.id, leadId));
}

const appendNote = (a: string | null, b: string | null, from: string) => (b?.trim() ? [a?.trim(), `${from}: ${b.trim()}`].filter(Boolean).join("\n\n") : a);

/**
 * Merge request `dropId` into `keepId` (same customer, same business): its quotes, visits, messages, photos and
 * notes move over, and the duplicate is deleted (so it isn't counted as lost).
 */
export async function mergeLeads(b: Business, keepId: string, dropId: string) {
  if (keepId === dropId) return { error: "Pick a different request." };
  const both = await db.select().from(schema.leads).where(and(eq(schema.leads.businessId, b.id), inArray(schema.leads.id, [keepId, dropId])));
  const keep = both.find((l) => l.id === keepId);
  const drop = both.find((l) => l.id === dropId);
  if (!keep || !drop) return { error: "Request not found." };
  if (keep.contactId !== drop.contactId) return { error: "Only requests from the same customer can be merged." };
  const [dropJob] = await db.select({ id: schema.jobs.id }).from(schema.jobs).where(eq(schema.jobs.leadId, drop.id)).limit(1);
  const [keepJob] = await db.select({ id: schema.jobs.id }).from(schema.jobs).where(eq(schema.jobs.leadId, keep.id)).limit(1);
  if (dropJob && keepJob) return { error: "Both requests already have a job. Merge isn't possible; close one of the jobs instead." };
  const label = drop.number ?? drop.title;

  await db.transaction(async (tx) => {
    const move = { leadId: keep.id };
    await tx.update(schema.quotes).set(move).where(eq(schema.quotes.leadId, drop.id));
    await tx.update(schema.jobs).set(move).where(eq(schema.jobs.leadId, drop.id));
    await tx.update(schema.scheduleEvents).set(move).where(eq(schema.scheduleEvents.leadId, drop.id));
    await tx.update(schema.inboxMessages).set(move).where(eq(schema.inboxMessages.leadId, drop.id));
    await tx.update(schema.chatConversations).set(move).where(eq(schema.chatConversations.leadId, drop.id));
    await tx.update(schema.teamMessages).set(move).where(eq(schema.teamMessages.leadId, drop.id));
    await tx.update(schema.workVisuals).set(move).where(eq(schema.workVisuals.leadId, drop.id));
    // One referral reward per request: keep the kept request's, else take the duplicate's.
    const [keptReward] = await tx.select({ id: schema.referralRewards.id }).from(schema.referralRewards).where(eq(schema.referralRewards.leadId, keep.id)).limit(1);
    if (!keptReward) await tx.update(schema.referralRewards).set(move).where(eq(schema.referralRewards.leadId, drop.id));

    const hints: LeadHints = {
      ...keep.hints,
      notDuplicates: [...(keep.hints?.notDuplicates ?? []), ...(drop.hints?.notDuplicates ?? [])].filter((id) => id !== drop.id && id !== keep.id),
      mergedFrom: [...(keep.hints?.mergedFrom ?? []), label, ...(drop.hints?.mergedFrom ?? [])],
    };
    await tx.update(schema.leads).set({
      notes: appendNote(keep.notes, drop.notes, `From ${label}`),
      estimatedValue: Math.max(keep.estimatedValue, drop.estimatedValue),
      scope: keep.scope ?? drop.scope,
      intake: keep.intake ?? drop.intake,
      jobWalk: keep.jobWalk ?? drop.jobWalk,
      walkOffer: keep.walkOffer ?? drop.walkOffer,
      contactCheck: keep.contactCheck?.status === "confirmed" ? keep.contactCheck : drop.contactCheck?.status === "confirmed" ? drop.contactCheck : keep.contactCheck ?? drop.contactCheck,
      attribution: keep.attribution ?? drop.attribution,
      referredById: keep.referredById ?? drop.referredById,
      hints,
    }).where(eq(schema.leads.id, keep.id));
    await tx.delete(schema.leads).where(eq(schema.leads.id, drop.id));
  });
  return { ok: `Merged ${label} into this request.` };
}

/**
 * Split a request into one request per job. The first name renames this request; each other name becomes a new
 * request for the same customer (messages, quotes and visits stay on this one).
 */
export async function splitLead(b: Business, leadId: string, names: string[], userId: string) {
  const jobs = names.map((n) => n.trim().slice(0, 200)).filter(Boolean);
  if (jobs.length < 2) return { error: "Give at least two job names." };
  const [lead] = await db.select().from(schema.leads).where(and(eq(schema.leads.id, leadId), eq(schema.leads.businessId, b.id)));
  if (!lead) return { error: "Request not found." };
  const from = lead.number ?? lead.title;
  const made = await db.transaction(async (tx) => {
    await tx.update(schema.leads).set({ title: jobs[0], hints: { ...lead.hints, jobs: undefined, jobsDismissed: true } }).where(eq(schema.leads.id, lead.id));
    const rows = [];
    for (const title of jobs.slice(1)) {
      const [n] = await tx.insert(schema.leads).values({
        businessId: b.id,
        contactId: lead.contactId,
        title,
        source: lead.source,
        notes: `Split from ${from}. The customer's messages are on that request.`,
        attribution: lead.attribution,
        referredById: lead.referredById,
        createdById: userId,
        hints: { splitFrom: from, jobsDismissed: true },
      }).returning({ id: schema.leads.id, number: schema.leads.number });
      rows.push(n);
    }
    return rows;
  });
  return { ok: `Split into ${jobs.length} requests.`, made };
}
