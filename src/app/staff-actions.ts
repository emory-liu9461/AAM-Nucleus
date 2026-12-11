"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { and, eq, gt, gte, inArray, lt, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { requireBusiness } from "@/lib/session";
import { addDays, atLocal, BLOCK_KINDS, businessTz, fmtTime, localDay, localTime, occurrences } from "@/lib/calendar";
import { cancelCrewInvites, crewFor, crewFromForm, feedPath, saveCrew } from "@/lib/staff";
import { emailSettings, postmarkConfigured, postmarkSend } from "@/lib/email";
import { appBase } from "@/lib/twilio";
import { sendScheduled, sendVisitCancelled } from "@/lib/workflow";
import { advanceStartedJobs, syncJobDates } from "@/lib/jobs";
import { DEFAULT_PREP, leadTime, usualTravel } from "@/lib/travel";
import { requirePlanner } from "@/lib/field";
import { bookedCrewHours, redatePlan, workHoursNeeded } from "@/lib/checklist";

const { staffMembers, eventStaff, scheduleEvents, jobs } = schema;

const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" && v.trim() ? v.trim() : null;
};
const refresh = (slug: string) => {
  revalidatePath(`/b/${slug}`, "layout");
  revalidatePath("/");
};

/* ---------- crew directory (owners and managers) ---------- */

export async function saveStaffMember(slug: string, staffId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_staff");
  const name = str(form, "name");
  if (!name) return { error: "Enter a name." };
  const email = str(form, "email")?.toLowerCase() ?? null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "That email address doesn't look right." };
  const color = /^#[0-9a-f]{6}$/i.test(str(form, "color") ?? "") ? (str(form, "color") as string) : "#2563eb";
  const values = {
    name: name.slice(0, 100),
    title: str(form, "title")?.slice(0, 60) ?? null,
    phone: str(form, "phone")?.slice(0, 40) ?? null,
    email,
    color,
    notes: str(form, "notes")?.slice(0, 1000) ?? null,
    sendInvites: form.get("sendInvites") === "on",
  };
  if (staffId) {
    const active = form.get("active") === "on";
    const [row] = await db.update(staffMembers).set({ ...values, active }).where(and(eq(staffMembers.id, staffId), eq(staffMembers.businessId, b.id))).returning({ id: staffMembers.id });
    if (!row) return { error: "Not found." };
  } else {
    await db.insert(staffMembers).values({ ...values, businessId: b.id });
  }
  refresh(slug);
  return { ok: staffId ? "Saved." : `${name} added.` };
}

/** Remove someone: they get cancellations for their upcoming work first. */
export async function removeStaffMember(slug: string, staffId: string) {
  const { business: b } = await requireBusiness(slug, "manage_staff");
  const upcoming = await db
    .select({ eventId: eventStaff.eventId })
    .from(eventStaff)
    .innerJoin(scheduleEvents, eq(scheduleEvents.id, eventStaff.eventId))
    .where(and(eq(eventStaff.staffId, staffId), eq(scheduleEvents.businessId, b.id), gt(scheduleEvents.endsAt, new Date())));
  const crews = await crewFor(upcoming.map((u) => u.eventId));
  for (const u of upcoming) {
    const rest = (crews.get(u.eventId) ?? []).filter((c) => c.staffId !== staffId).map((c) => ({ staffId: c.staffId, role: c.role }));
    await saveCrew(b, u.eventId, rest);
  }
  await db.delete(staffMembers).where(and(eq(staffMembers.id, staffId), eq(staffMembers.businessId, b.id)));
  refresh(slug);
}

/** A new private calendar link (the old one stops working), e.g. after someone leaves. */
export async function resetCalendarLink(slug: string, staffId: string) {
  const { business: b } = await requireBusiness(slug, "manage_staff");
  await db
    .update(staffMembers)
    .set({ calendarToken: sql`replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')` })
    .where(and(eq(staffMembers.id, staffId), eq(staffMembers.businessId, b.id)));
  refresh(slug);
}

export async function emailCalendarLink(slug: string, staffId: string, _: FormState, _form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_staff");
  const [s] = await db.select().from(staffMembers).where(and(eq(staffMembers.id, staffId), eq(staffMembers.businessId, b.id)));
  if (!s) return { error: "Not found." };
  if (!s.email) return { error: "Add their email address first." };
  if (!postmarkConfigured()) return { error: "Email isn't connected yet (POSTMARK_SERVER_TOKEN)." };
  const es = emailSettings(b);
  if (!es.fromAddress) return { error: "Set the business email address first (Inbox → Settings)." };
  const url = `${appBase(await headers())}${feedPath(s.calendarToken)}`;
  const webcal = url.replace(/^https?:/, "webcal:");
  const text = [
    `Hi ${s.name.split(" ")[0]},`,
    "",
    `Here's your ${b.name} work calendar. Add it once and every job you're scheduled for shows up in your calendar app, and stays up to date.`,
    "",
    `Google Calendar (on a computer): https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`,
    `Outlook: https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(url)}&name=${encodeURIComponent(b.name)}`,
    `iPhone / Mac: ${webcal}`,
    "",
    `Or add this address as a calendar subscription ("From URL") in any calendar app: ${url}`,
    "",
    "Keep this link to yourself: anyone with it can see your schedule.",
    "",
    b.name,
  ].join("\n");
  try {
    await postmarkSend({ from: `"${es.fromName.replace(/"/g, "")}" <${es.fromAddress}>`, to: s.email, replyTo: es.fromAddress, subject: `Your ${b.name} work calendar`, text });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't send." };
  }
  return { ok: `Sent to ${s.email}.` };
}

/* ---------- scheduling work with a crew (everyone with access to the business) ---------- */

export async function saveWork(slug: string, eventId: string | null, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user } = await requireBusiness(slug);
  const tz = businessTz(b);
  const date = str(form, "date");
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Choose a date." };
  const from = str(form, "start") ?? "08:00";
  const to = str(form, "end") ?? "16:00";
  if (!/^\d{2}:\d{2}$/.test(from) || !/^\d{2}:\d{2}$/.test(to)) return { error: "Times should look like 08:00." };
  const lastDay = str(form, "endDate") ?? date;
  const days = Math.round((Date.parse(`${lastDay}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 864e5) + 1;
  if (!Number.isFinite(days) || days < 1) return { error: "The last day can't be before the first day." };
  if (days > 90) return { error: "Schedule at most 90 days at a time." };
  const startsAt = atLocal(date, from, tz);
  const firstEnd = atLocal(date, to, tz);
  if (firstEnd <= startsAt) return { error: "The end time must be after the start time." };
  const endsAt = days > 1 ? atLocal(addDays(date, days - 1), to, tz) : firstEnd;

  const jobId = str(form, "jobId");
  let job: { name: string; contactId: string } | undefined;
  if (jobId) {
    [job] = await db.select({ name: jobs.name, contactId: jobs.contactId }).from(jobs).where(and(eq(jobs.id, jobId), eq(jobs.businessId, b.id)));
    if (!job) return { error: "That job wasn't found." };
  }
  const title = (str(form, "title") ?? job?.name)?.slice(0, 200);
  if (!title) return { error: "Give the work a title, or pick a job." };
  const type = (str(form, "type") ?? "job_work") as (typeof schema.eventType.enumValues)[number];
  if (!schema.eventType.enumValues.includes(type)) return { error: "Unknown type." };
  const notes = str(form, "notes")?.slice(0, 2000) ?? null;

  let id = eventId;
  let timeChanged = false;
  let previousJobId: string | null = null;
  if (eventId) {
    const [old] = await db.select().from(scheduleEvents).where(and(eq(scheduleEvents.id, eventId), eq(scheduleEvents.businessId, b.id)));
    if (!old) return { error: "Not found." };
    previousJobId = old.jobId;
    timeChanged =
      old.startsAt.getTime() !== startsAt.getTime() || old.endsAt.getTime() !== endsAt.getTime() || old.days !== days ||
      old.title !== title || (old.notes ?? null) !== notes || (old.jobId ?? null) !== jobId;
    await db
      .update(scheduleEvents)
      .set({ title, type, jobId, contactId: job ? job.contactId : old.contactId, startsAt, endsAt, days, notes, ...(timeChanged ? { sequence: old.sequence + 1 } : {}) })
      .where(eq(scheduleEvents.id, eventId));
  } else {
    const [row] = await db
      .insert(scheduleEvents)
      .values({ businessId: b.id, jobId, contactId: job?.contactId ?? null, title, type, startsAt, endsAt, days, notes, createdById: user.id })
      .returning({ id: scheduleEvents.id });
    id = row.id;
  }
  const { sent, problems } = await saveCrew(b, id!, crewFromForm(form), { timeChanged });
  // The job's dates follow its schedule (and the job it was moved off, if any).
  await syncJobDates(b, jobId);
  if (previousJobId && previousJobId !== jobId) await syncJobDates(b, previousJobId);
  await advanceStartedJobs(b.id);
  // Customer workflow: tell the customer when we're coming (new work, or a changed time).
  let customer = "";
  if (jobId && (!eventId || timeChanged)) {
    const r = await sendScheduled(b, id!, { userId: user.id, changed: Boolean(eventId) }).catch((e) => (console.error("scheduled message:", e), null));
    if (r?.channels.length) customer = ` The customer was told by ${r.channels.join(" and ").replace("sms", "text")}.`;
  }
  refresh(slug);
  const invites = sent ? ` Calendar invite${sent === 1 ? "" : "s"} sent to ${sent} ${sent === 1 ? "person" : "people"}.` : "";
  const issues = problems.length ? ` Not sent: ${problems.join("; ")}.` : "";
  return { ok: `${eventId ? "Saved." : "Scheduled."}${invites}${issues}${customer}` };
}

/** Delete scheduled work; the crew get a cancellation that removes it from their calendars. */
export async function deleteWork(slug: string, eventId: string) {
  const { business: b, user } = await requireBusiness(slug);
  await sendVisitCancelled(b, eventId, { userId: user.id }).catch((e) => console.error("visit cancelled message:", e)); // the customer, if it was still to come
  await cancelCrewInvites(b, eventId);
  const [gone] = await db.delete(scheduleEvents).where(and(eq(scheduleEvents.id, eventId), eq(scheduleEvents.businessId, b.id))).returning({ jobId: scheduleEvents.jobId });
  await syncJobDates(b, gone?.jobId);
  refresh(slug);
}

/* ---------- site visits from a request (lead page) ---------- */

const teamPicks = (form: FormData) => [...new Set(form.getAll("team").map(String).filter((v) => /^[0-9a-f-]{36}$/.test(v)))].slice(0, 20);

/**
 * Book a site visit for a request and assign the team. Each person gets a calendar invite, and the
 * job's team chat opens with a note saying who's going and when.
 */
export async function bookSiteVisit(slug: string, leadId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user } = await requireBusiness(slug);
  const [lead] = await db.select().from(schema.leads).where(and(eq(schema.leads.id, leadId), eq(schema.leads.businessId, b.id)));
  if (!lead) return { error: "Request not found." };
  const [c] = await db.select().from(schema.contacts).where(eq(schema.contacts.id, lead.contactId));
  const tz = businessTz(b);
  const date = str(form, "date");
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Choose a date." };
  const from = str(form, "start") ?? "09:00";
  const to = str(form, "end") ?? "10:00";
  if (!/^\d{2}:\d{2}$/.test(from) || !/^\d{2}:\d{2}$/.test(to)) return { error: "Times should look like 09:00." };
  const startsAt = atLocal(date, from, tz);
  const endsAt = atLocal(date, to, tz);
  if (endsAt <= startsAt) return { error: "The end time must be after the start time." };
  const team = teamPicks(form);
  const notes = str(form, "notes")?.slice(0, 2000) ?? null;
  const name = [c?.firstName, c?.lastName].filter(Boolean).join(" ") || lead.title;
  const [ev] = await db
    .insert(scheduleEvents)
    .values({ businessId: b.id, leadId: lead.id, contactId: lead.contactId, title: `Site visit – ${name}`, type: "site_visit", startsAt, endsAt, notes, createdById: user.id })
    .returning({ id: scheduleEvents.id });
  const { sent, problems } = await saveCrew(b, ev.id, team.map((staffId) => ({ staffId, role: null })));
  if (lead.stage === "new" || lead.stage === "contacted") await db.update(schema.leads).set({ stage: "site_visit" }).where(eq(schema.leads.id, lead.id));
  refresh(slug);
  revalidatePath("/chat");
  const invites = sent ? ` Calendar invite${sent === 1 ? "" : "s"} sent to ${sent}.` : "";
  const issues = problems.length ? ` Not sent: ${problems.join("; ")}.` : "";
  return { ok: `Site visit booked.${team.length ? " The team chat for this job is open." : " Assign someone to open the team chat."}${invites}${issues}` };
}

/** Change who's going on a scheduled visit or job work (people added are announced in the team chat). */
export async function setVisitTeam(slug: string, eventId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug);
  const before = (await crewFor([eventId])).get(eventId) ?? [];
  const team = teamPicks(form);
  const { sent, problems } = await saveCrew(b, eventId, team.map((staffId) => ({ staffId, role: before.find((r) => r.staffId === staffId)?.role ?? null })));
  refresh(slug);
  revalidatePath("/chat");
  return problems.length ? { error: `Saved, but not sent: ${problems.join("; ")}` } : { ok: `Team saved.${sent ? ` ${sent} invite${sent === 1 ? "" : "s"} sent.` : ""}` };
}

/* ---------- crew day planner: each person's time on a job, in 30-minute steps ---------- */

type BlockKind = keyof typeof BLOCK_KINDS;
const halfHour = (v: string | null) => (v && /^([01]\d|2[0-3]):(00|30)$/.test(v) ? v : null);

/** Who's already booked between two times (any job), so nobody is in two places at once. */
async function clashes(b: { id: string }, tz: string, staffIds: string[], startsAt: Date, endsAt: Date, except: string[] = []) {
  if (!staffIds.length) return [];
  const rows = await db
    .select({ e: scheduleEvents, staffId: eventStaff.staffId, name: staffMembers.name })
    .from(eventStaff)
    .innerJoin(scheduleEvents, eq(scheduleEvents.id, eventStaff.eventId))
    .innerJoin(staffMembers, eq(staffMembers.id, eventStaff.staffId))
    .where(and(eq(scheduleEvents.businessId, b.id), inArray(eventStaff.staffId, staffIds), lt(scheduleEvents.startsAt, endsAt), gt(scheduleEvents.endsAt, startsAt)));
  // Multi-day work repeats the same hours each day: check the actual day's hours.
  return rows.filter(({ e }) => !except.includes(e.id)).filter(({ e }) => occurrences(e, tz).some((o) => o.start < endsAt && o.end > startsAt)).map((r) => `${r.name} (${r.e.title}, ${fmtTime(occurrences(r.e, tz).find((o) => o.start < endsAt && o.end > startsAt)!.start, tz)})`);
}

/**
 * Book people onto a job for part of a day: on site, prep, driving, picking up materials or a break.
 * One entry per person, so each gets it in their calendar and Field app. For time on site, travel
 * and prep before it are suggested automatically per person (and travel back, if asked):
 * see lib/travel. Everything except time on site is crew-only: the customer isn't texted about it.
 */
export async function addCrewBlocks(slug: string, jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user, job } = await requirePlanner(slug, jobId);
  const tz = businessTz(b);
  const date = str(form, "date");
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Choose a day." };
  const from = halfHour(str(form, "start"));
  const to = halfHour(str(form, "end"));
  if (!from || !to) return { error: "Pick start and end times (every 30 minutes)." };
  const startsAt = atLocal(date, from, tz);
  const endsAt = atLocal(date, to, tz);
  if (endsAt <= startsAt) return { error: "The end time must be after the start time." };
  const kind = (str(form, "kind") ?? "job_work") as BlockKind;
  if (!(kind in BLOCK_KINDS)) return { error: "Unknown kind of time." };
  const who = [...new Set(form.getAll("who").map(String))].filter((v) => /^[0-9a-f-]{36}$/.test(v)).slice(0, 20);
  if (!who.length) return { error: "Pick who this is for." };
  const mine = await db.select({ id: staffMembers.id, name: staffMembers.name }).from(staffMembers).where(and(eq(staffMembers.businessId, b.id), inArray(staffMembers.id, who)));
  if (mine.length !== who.length) return { error: "Pick people from this business's crew." };
  const nameOf = new Map(mine.map((m) => [m.id, m.name]));
  const note = str(form, "note")?.slice(0, 300) ?? null;
  let task: string | null = null;
  const itemId = str(form, "itemId");
  if (itemId) {
    const [it] = await db.select({ label: schema.jobChecklistItems.label }).from(schema.jobChecklistItems).where(and(eq(schema.jobChecklistItems.id, itemId), eq(schema.jobChecklistItems.jobId, jobId)));
    task = it?.label ?? null;
  }
  const allowOverlap = form.get("allowOverlap") === "on";

  // What to book for each person: the time itself, plus suggested prep and travel around time on site.
  type Block = { staffId: string; type: string; startsAt: Date; endsAt: Date; title: string; notes: string | null };
  const where = job.address ? ` to ${job.address}` : "";
  const mainTitle =
    kind === "travel" ? `Travel${note ? ` – ${note}` : where}` :
    kind === "materials" ? `Material pickup${note ? ` – ${note}` : ""} (${job.name})` :
    kind === "prep" ? `Prep${note ? ` – ${note}` : ""} (${job.name})` :
    kind === "break" ? "Break" :
    task ? `${task} (${job.name})` : job.name;
  const mainNotes = [task && kind !== "job_work" ? `Task: ${task}` : null, note && kind === "job_work" ? note : null].filter(Boolean).join("\n") || null;
  const plan: Block[] = [];
  const summary: string[] = [];
  const gaps: string[] = [];
  const travelPick = str(form, "travel") ?? "auto";
  const prepPick = Number(str(form, "prep") ?? DEFAULT_PREP);
  const back = form.get("travelBack") === "on";
  const usual = kind === "job_work" && travelPick === "auto" ? await usualTravel(b.id, jobId) : null;
  const dayStart = atLocal(date, "00:00", tz);
  const hhmm = (d: Date) => fmtTime(d, tz);
  for (const staffId of who) {
    plan.push({ staffId, type: kind, startsAt, endsAt, title: mainTitle, notes: mainNotes });
    if (kind !== "job_work" || travelPick === "none") continue;
    const lead = usual
      ? await leadTime(b.id, jobId, staffId, startsAt, dayStart, [0, 30, 60, 90].includes(prepPick) ? prepPick : DEFAULT_PREP, usual)
      : { travel: Number(travelPick) || 0, prep: [0, 30, 60, 90].includes(prepPick) ? prepPick : 0, why: "as chosen", fromJob: false, gapStart: null };
    const arrive = new Date(startsAt.getTime() - lead.travel * 60000);
    const prepFrom = new Date(arrive.getTime() - lead.prep * 60000);
    if (lead.gapStart && lead.gapStart > (lead.prep ? prepFrom : arrive)) gaps.push(`${nameOf.get(staffId)} finishes their earlier job at ${hhmm(lead.gapStart)} and needs ${lead.travel} min to get here`);
    if (lead.prep) plan.push({ staffId, type: "prep", startsAt: prepFrom, endsAt: arrive, title: `Prep / load up (${job.name})`, notes: "Load the truck: materials, tools, drop cloths." });
    if (lead.travel) plan.push({ staffId, type: "travel", startsAt: arrive, endsAt: startsAt, title: `Travel${where}`, notes: null });
    if (back && (lead.travel || usual)) {
      const t = lead.travel || usual?.minutes || 30;
      plan.push({ staffId, type: "travel", startsAt: endsAt, endsAt: new Date(endsAt.getTime() + t * 60000), title: "Travel back", notes: null });
    }
    if (lead.prep || lead.travel) summary.push(`${nameOf.get(staffId)}: ${[lead.prep && `prep from ${hhmm(prepFrom)}`, lead.travel && `${lead.travel} min travel (${lead.why})`].filter(Boolean).join(", ")}`);
  }
  if (!allowOverlap) {
    if (gaps.length) return { error: `Not enough time between jobs: ${gaps.join("; ")}. Start later, pick less travel, or tick "Allow overlap".` };
    const busy: string[] = [];
    for (const p of plan) busy.push(...(await clashes(b, tz, [p.staffId], p.startsAt, p.endsAt)));
    if (busy.length) return { error: `Already booked then: ${[...new Set(busy)].join("; ")}. Pick another time, or tick "Allow overlap".` };
  }

  let sent = 0;
  const problems: string[] = [];
  let first: string | null = null;
  for (const p of plan) {
    const [ev] = await db
      .insert(scheduleEvents)
      .values({ businessId: b.id, jobId, contactId: job.contactId, title: p.title.slice(0, 200), type: p.type as (typeof schema.eventType.enumValues)[number], startsAt: p.startsAt, endsAt: p.endsAt, days: 1, notes: p.notes, createdById: user.id })
      .returning({ id: scheduleEvents.id });
    if (p.type === kind) first ??= ev.id;
    const r = await saveCrew(b, ev.id, [{ staffId: p.staffId, role: null }]);
    sent += r.sent;
    problems.push(...r.problems);
  }
  await syncJobDates(b, jobId);
  let customer = "";
  if (kind === "job_work" && form.get("tellCustomer") === "on" && first) {
    const r = await sendScheduled(b, first, { userId: user.id }).catch((e) => (console.error("scheduled message:", e), null));
    if (r?.channels.length) customer = " The customer was told.";
  }
  refresh(slug);
  revalidatePath(`/b/${slug}/jobs/${jobId}`);
  return {
    ok: `Booked ${who.length} ${who.length === 1 ? "person" : "people"}, ${from}–${to}.${summary.length ? ` Added ${summary.join("; ")}.` : ""}${sent ? ` ${sent} calendar invite${sent === 1 ? "" : "s"} sent.` : ""}${problems.length ? ` Not sent: ${[...new Set(problems)].join("; ")}.` : ""}${customer}`,
  };
}

/** Copy one day's plan for this job (everyone's blocks) to another day. */
export async function copyCrewDay(slug: string, jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user } = await requirePlanner(slug, jobId);
  const tz = businessTz(b);
  const from = str(form, "from");
  const to = str(form, "to");
  if (!from || !to || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return { error: "Choose the day to copy to." };
  if (from === to) return { error: "Pick a different day." };
  const dayStart = atLocal(from, "00:00", tz);
  const dayEnd = atLocal(addDays(from, 1), "00:00", tz);
  const src = await db.select().from(scheduleEvents).where(and(eq(scheduleEvents.businessId, b.id), eq(scheduleEvents.jobId, jobId), eq(scheduleEvents.days, 1), gte(scheduleEvents.startsAt, dayStart), lt(scheduleEvents.startsAt, dayEnd)));
  if (!src.length) return { error: "Nothing planned that day to copy." };
  const crew = await crewFor(src.map((e) => e.id));
  const shift = atLocal(to, "12:00", tz).getTime() - atLocal(from, "12:00", tz).getTime();
  const busy: string[] = [];
  for (const e of src) busy.push(...(await clashes(b, tz, (crew.get(e.id) ?? []).map((c) => c.staffId), new Date(e.startsAt.getTime() + shift), new Date(e.endsAt.getTime() + shift))));
  if (busy.length && form.get("allowOverlap") !== "on") return { error: `Already booked on that day: ${[...new Set(busy)].join("; ")}.` };
  let sent = 0;
  for (const e of src) {
    const [ev] = await db
      .insert(scheduleEvents)
      .values({ businessId: b.id, jobId, contactId: e.contactId, title: e.title, type: e.type, startsAt: new Date(e.startsAt.getTime() + shift), endsAt: new Date(e.endsAt.getTime() + shift), days: 1, notes: e.notes, createdById: user.id })
      .returning({ id: scheduleEvents.id });
    sent += (await saveCrew(b, ev.id, (crew.get(e.id) ?? []).map((c) => ({ staffId: c.staffId, role: c.role })))).sent;
  }
  await syncJobDates(b, jobId);
  refresh(slug);
  revalidatePath(`/b/${slug}/jobs/${jobId}`);
  return { ok: `Copied ${src.length} block${src.length === 1 ? "" : "s"}.${sent ? ` ${sent} invite${sent === 1 ? "" : "s"} sent.` : ""}` };
}

/** Remove one person's block of time from a job's crew schedule (they get a cancellation). */
export async function removeCrewBlock(slug: string, jobId: string, eventId: string) {
  const { business: b, user } = await requirePlanner(slug, jobId);
  const [e] = await db.select().from(scheduleEvents).where(and(eq(scheduleEvents.id, eventId), eq(scheduleEvents.jobId, jobId), eq(scheduleEvents.businessId, b.id)));
  if (!e) return;
  await sendVisitCancelled(b, eventId, { userId: user.id }).catch((err) => console.error("visit cancelled message:", err));
  await cancelCrewInvites(b, eventId);
  await db.delete(scheduleEvents).where(eq(scheduleEvents.id, eventId));
  await syncJobDates(b, jobId);
  refresh(slug);
  revalidatePath(`/b/${slug}/jobs/${jobId}`);
  revalidatePath(`/field/${jobId}`);
}

/** Pick who runs a job: its schedule, timing and checklist (office only). */
export async function setJobManager(slug: string, jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug);
  const id = String(form.get("managerId") ?? "");
  let managerId: string | null = null;
  if (id) {
    const [u] = await db.select({ id: schema.users.id, role: schema.users.role }).from(schema.users).where(and(eq(schema.users.id, id), eq(schema.users.active, true)));
    if (!u) return { error: "Pick someone on the team." };
    if (u.role !== "owner") {
      const [m] = await db.select().from(schema.userBusinesses).where(and(eq(schema.userBusinesses.userId, id), eq(schema.userBusinesses.businessId, b.id)));
      if (!m) return { error: "They don't have access to this business (Team page)." };
    }
    managerId = u.id;
  }
  const [j] = await db.update(jobs).set({ managerId }).where(and(eq(jobs.id, jobId), eq(jobs.businessId, b.id))).returning({ id: jobs.id });
  if (!j) return { error: "Job not found." };
  refresh(slug);
  revalidatePath(`/b/${slug}/jobs/${jobId}`);
  revalidatePath("/field");
  return { ok: managerId ? "Saved. They can now run this job's schedule and checklist." : "No manager for this job." };
}

/**
 * The job's window and work: start and end dates (picked by hand, so bookings won't shrink them)
 * and the crew hours the work needs (blank = the quote's labour). The plan's days follow.
 */
export async function setJobWindow(slug: string, jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requirePlanner(slug, jobId);
  const d = (k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(String(form.get(k) ?? "")) ? String(form.get(k)) : null);
  const startDate = d("startDate");
  const endDate = d("endDate") ?? startDate;
  if (!startDate) return { error: "Pick a start date." };
  if (endDate! < startDate) return { error: "The end date is before the start date." };
  if ((Date.parse(endDate!) - Date.parse(startDate)) / 864e5 > 120) return { error: "That's more than 4 months. Pick a shorter window." };
  const raw = String(form.get("workHours") ?? "").trim();
  const hours = raw === "" ? null : Math.round(Number(raw) * 2) / 2;
  if (hours !== null && !(hours > 0 && hours <= 5000)) return { error: "Work hours should be a number like 16 or 7.5 (or blank to use the quote)." };
  await db.update(jobs).set({ startDate, endDate, datesSet: true, workHours: hours === null ? null : String(hours) }).where(and(eq(jobs.id, jobId), eq(jobs.businessId, b.id)));
  await syncJobDates(b, jobId); // widen to any bookings outside the window; re-dates the plan
  await redatePlan(jobId);
  refresh(slug);
  revalidatePath(`/b/${slug}/jobs/${jobId}`);
  revalidatePath(`/field/${jobId}`);
  return { ok: "Saved. Assign the hours in the grid below, or use “Fill the remaining hours”." };
}

/**
 * The job's hours grid: each person's hours on site for each day, in 30-minute steps, set by
 * whoever runs the job. A changed cell replaces that person's on-site, prep and travel time on
 * the job that day; prep and travel before it are added again automatically (if ticked). Nothing
 * changes unless every cell can be booked.
 */
export async function saveHoursGrid(slug: string, jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user, job } = await requirePlanner(slug, jobId);
  const tz = businessTz(b);
  const cells = new Map<string, { staffId: string; day: string; from: string; to: string }>();
  for (const [k, v] of form.entries()) {
    const m = k.match(/^h_([0-9a-f-]{36})_(\d{4}-\d{2}-\d{2})_(from|to)$/);
    if (!m) continue;
    const key = `${m[1]}_${m[2]}`;
    const c = cells.get(key) ?? { staffId: m[1], day: m[2], from: "", to: "" };
    c[m[3] as "from" | "to"] = String(v);
    cells.set(key, c);
  }
  if (!cells.size) return { error: "Nothing to save." };
  const staffIds = [...new Set([...cells.values()].map((c) => c.staffId))];
  const crew = await db.select({ id: staffMembers.id, name: staffMembers.name }).from(staffMembers).where(and(eq(staffMembers.businessId, b.id), inArray(staffMembers.id, staffIds)));
  const nameOf = new Map(crew.map((m) => [m.id, m.name]));
  if (crew.length !== staffIds.length) return { error: "Pick people from this business's crew." };
  const auto = form.get("autoTravel") === "on";
  const usual = auto ? await usualTravel(b.id, jobId) : null;
  const where = job.address ? ` to ${job.address}` : "";
  const hhmm = (d: Date) => fmtTime(d, tz);

  // This job's on-site, prep and travel time per person per day, as it is now.
  const days = [...new Set([...cells.values()].map((c) => c.day))].sort();
  const existing = await db
    .select({ e: scheduleEvents, staffId: eventStaff.staffId })
    .from(eventStaff)
    .innerJoin(scheduleEvents, eq(scheduleEvents.id, eventStaff.eventId))
    .where(and(eq(scheduleEvents.jobId, jobId), inArray(eventStaff.staffId, staffIds), inArray(scheduleEvents.type, ["job_work", "prep", "travel"]), eq(scheduleEvents.days, 1), gte(scheduleEvents.startsAt, atLocal(days[0], "00:00", tz)), lt(scheduleEvents.startsAt, atLocal(addDays(days[days.length - 1], 1), "00:00", tz))));

  type Block = { staffId: string; type: "job_work" | "prep" | "travel"; startsAt: Date; endsAt: Date; title: string; notes: string | null };
  const remove: string[] = [];
  const add: Block[] = [];
  const errors: string[] = [];
  let changed = 0;
  for (const c of cells.values()) {
    const who = nameOf.get(c.staffId)!;
    const from = halfHour(c.from);
    const to = halfHour(c.to);
    if ((c.from && !from) || (c.to && !to)) { errors.push(`${who}, ${c.day}: times go in 30-minute steps`); continue; }
    if (!!from !== !!to) { errors.push(`${who}, ${c.day}: pick both a start and an end`); continue; }
    const mine = existing.filter((x) => x.staffId === c.staffId && localDay(x.e.startsAt, tz) === c.day);
    const work = mine.filter((x) => x.e.type === "job_work");
    const now = work.length ? [localTime(work.reduce((a, x) => (x.e.startsAt < a ? x.e.startsAt : a), work[0].e.startsAt), tz), localTime(work.reduce((a, x) => (x.e.endsAt > a ? x.e.endsAt : a), work[0].e.endsAt), tz)] : null;
    if ((!from && !now) || (from && now && now[0] === from && now[1] === to && work.length === 1)) continue; // unchanged
    changed++;
    remove.push(...mine.map((x) => x.e.id));
    if (!from) continue;
    const startsAt = atLocal(c.day, from, tz);
    const endsAt = atLocal(c.day, to!, tz);
    if (endsAt <= startsAt) { errors.push(`${who}, ${c.day}: the end is before the start`); continue; }
    add.push({ staffId: c.staffId, type: "job_work", startsAt, endsAt, title: job.name, notes: null });
    if (usual) {
      const lead = await leadTime(b.id, jobId, c.staffId, startsAt, atLocal(c.day, "00:00", tz), DEFAULT_PREP, usual);
      const arrive = new Date(startsAt.getTime() - lead.travel * 60000);
      const prepFrom = new Date(arrive.getTime() - lead.prep * 60000);
      if (lead.gapStart && lead.gapStart > (lead.prep ? prepFrom : arrive) && form.get("allowOverlap") !== "on")
        errors.push(`${who}, ${c.day}: finishes another job at ${hhmm(lead.gapStart)} and needs ${lead.travel} min to get here`);
      if (lead.prep) add.push({ staffId: c.staffId, type: "prep", startsAt: prepFrom, endsAt: arrive, title: `Prep / load up (${job.name})`, notes: "Load the truck: materials, tools, drop cloths." });
      if (lead.travel) add.push({ staffId: c.staffId, type: "travel", startsAt: arrive, endsAt: startsAt, title: `Travel${where}`, notes: null });
    }
  }
  if (!changed && !errors.length) return { ok: "No changes." };
  if (form.get("allowOverlap") !== "on") {
    for (const a of add) {
      const busy = await clashes(b, tz, [a.staffId], a.startsAt, a.endsAt, remove);
      if (busy.length) errors.push(`${nameOf.get(a.staffId)}, ${localDay(a.startsAt, tz)}: already booked (${busy.map((x) => x.replace(/^[^(]*\(/, "").replace(/\)$/, "")).join("; ")})`);
    }
  }
  if (errors.length) return { error: `Nothing saved. ${[...new Set(errors)].join(". ")}.` };

  for (const id of [...new Set(remove)]) {
    await cancelCrewInvites(b, id);
    await db.delete(scheduleEvents).where(eq(scheduleEvents.id, id));
  }
  let sent = 0;
  for (const a of add) {
    const [ev] = await db
      .insert(scheduleEvents)
      .values({ businessId: b.id, jobId, contactId: job.contactId, title: a.title.slice(0, 200), type: a.type, startsAt: a.startsAt, endsAt: a.endsAt, days: 1, notes: a.notes, createdById: user.id })
      .returning({ id: scheduleEvents.id });
    sent += (await saveCrew(b, ev.id, [{ staffId: a.staffId, role: null }])).sent;
  }
  await syncJobDates(b, jobId);
  await advanceStartedJobs(b.id);
  refresh(slug);
  revalidatePath(`/b/${slug}/jobs/${jobId}`);
  revalidatePath(`/field/${jobId}`);
  const saved = `Saved ${changed} change${changed === 1 ? "" : "s"}.${sent ? ` ${sent} calendar update${sent === 1 ? "" : "s"} sent.` : ""}`;
  const [j] = await db.select().from(jobs).where(eq(jobs.id, jobId));
  const needed = j ? await workHoursNeeded(j) : null;
  const booked = needed ? await bookedCrewHours(b, jobId) : 0;
  // Saved, but say so loudly when it's now more than the work was estimated at.
  if (needed && booked > needed.hours) return { error: `${saved} But this job now has ${booked} crew hours, ${Math.round((booked - needed.hours) * 10) / 10} h over the ${needed.hours}-hour estimate.` };
  return { ok: saved };
}
