"use server";

import { headers } from "next/headers";
import { channelsText } from "@/lib/format";
import { revalidatePath } from "next/cache";
import { and, eq, gt, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { requireBusiness } from "@/lib/session";
import { addDays, atLocal, businessTz, localDay } from "@/lib/calendar";
import { cancelCrewInvites, crewFor, crewFromForm, feedPath, saveCrew } from "@/lib/staff";
import { emailSettings, postmarkConfigured, postmarkSend } from "@/lib/email";
import { appBase } from "@/lib/twilio";
import { sendScheduled, sendVisitCancelled } from "@/lib/workflow";
import { advanceStartedJobs, syncJobDates } from "@/lib/jobs";
import { requirePlanner } from "@/lib/field";
import { jobWindow, redatePlan } from "@/lib/checklist";
import { syncChecklistBookings } from "@/lib/checklist-bookings";
import { providersFromCrew } from "@/lib/providers";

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
    hourlyCost: (() => {
      const v = String(form.get("hourlyCost") ?? "").replace(/[$,\s]/g, "");
      return v && Number(v) > 0 && Number(v) < 10000 ? Math.round(Number(v) * 100) : null;
    })(),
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
    if (r?.channels.length) customer = ` The customer was told by ${channelsText(r.channels)}.`;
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

/** Pick who runs a job (one or more people): its schedule, timing and checklist (office only). */
export async function setJobManager(slug: string, jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug);
  const ids = [...new Set(form.getAll("managerIds").map(String).filter((v) => /^[0-9a-f-]{36}$/.test(v)))].slice(0, 10);
  const managerIds: string[] = [];
  for (const id of ids) {
    const [u] = await db.select({ id: schema.users.id, role: schema.users.role, name: schema.users.name }).from(schema.users).where(and(eq(schema.users.id, id), eq(schema.users.active, true)));
    if (!u) return { error: "Pick people on the team." };
    if (u.role !== "owner") {
      const [m] = await db.select().from(schema.userBusinesses).where(and(eq(schema.userBusinesses.userId, id), eq(schema.userBusinesses.businessId, b.id)));
      if (!m) return { error: `${u.name} doesn't have access to this business (Team page).` };
    }
    managerIds.push(u.id);
  }
  const [j] = await db.update(jobs).set({ managerIds, managerId: managerIds[0] ?? null }).where(and(eq(jobs.id, jobId), eq(jobs.businessId, b.id))).returning({ id: jobs.id });
  if (!j) return { error: "Job not found." };
  refresh(slug);
  revalidatePath(`/b/${slug}/jobs/${jobId}`);
  revalidatePath("/field");
  return { ok: managerIds.length ? `Saved. ${managerIds.length === 1 ? "They" : `All ${managerIds.length}`} can run this job's schedule and checklist.` : "No manager for this job." };
}

/**
 * The job's crew (Staffing): they're on every task by default, ticked in the task list's Who; untick
 * someone on a task they're not part of. Dated tasks book them.
 */
export async function setJobCrew(slug: string, jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user } = await requirePlanner(slug, jobId);
  const ids = [...new Set(form.getAll("crewIds").map(String).filter((v) => /^[0-9a-f-]{36}$/.test(v)))].slice(0, 30);
  const ok = ids.length ? await db.select({ id: schema.staffMembers.id }).from(schema.staffMembers).where(and(eq(schema.staffMembers.businessId, b.id), eq(schema.staffMembers.active, true), sql`${schema.staffMembers.id} = any(${`{${ids.join(",")}}`}::uuid[])`)) : [];
  const crewIds = ids.filter((id) => ok.some((r) => r.id === id));
  await db.update(jobs).set({ crewIds }).where(and(eq(jobs.id, jobId), eq(jobs.businessId, b.id)));
  // A work provider picked as crew has the job: their login runs it, and their price and payouts are tracked.
  await providersFromCrew(b, jobId, crewIds);
  await syncChecklistBookings(jobId, { userId: user.id, skipDates: true });
  refresh(slug);
  revalidatePath(`/b/${slug}/jobs/${jobId}`);
  revalidatePath(`/field/${jobId}`);
  return { ok: crewIds.length ? `Saved. ${crewIds.length === 1 ? "They're" : `All ${crewIds.length} are`} ticked on every task in the list: untick anyone not on a task.` : "No crew picked." };
}

/**
 * The job's window and work: start and end dates (picked by hand, so bookings won't shrink them)
 * and the crew hours the work needs (blank = the quote's labour). The plan's days follow.
 */
export async function setJobWindow(slug: string, jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user, job } = await requirePlanner(slug, jobId);
  const d = (k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(String(form.get(k) ?? "")) ? String(form.get(k)) : null);
  const startDate = d("startDate");
  const endDate = d("endDate") ?? startDate;
  if (!startDate) return { error: "Pick a start date." };
  if (endDate! < startDate) return { error: "The end date is before the start date." };
  if ((Date.parse(endDate!) - Date.parse(startDate)) / 864e5 > 120) return { error: "That's more than 4 months. Pick a shorter window." };
  const raw = String(form.get("workHours") ?? "").trim();
  const hours = raw === "" ? null : Math.round(Number(raw) * 2) / 2;
  if (hours !== null && !(hours > 0 && hours <= 5000)) return { error: "Work hours should be a number like 16 or 7.5 (or blank to use the quote)." };
  // Moving the start moves the whole plan (not-done items and their crew bookings) by the same days.
  const list = await db.select().from(schema.jobChecklistItems).where(eq(schema.jobChecklistItems.jobId, jobId));
  const was = jobWindow(job, list, localDay(new Date(), businessTz(b))).from;
  const shift = Math.round((Date.parse(startDate) - Date.parse(was)) / 864e5);
  await db.update(jobs).set({ startDate, endDate, datesSet: true, workHours: hours === null ? null : String(hours) }).where(and(eq(jobs.id, jobId), eq(jobs.businessId, b.id)));
  if (shift)
    for (const i of list)
      if (!i.doneAt && i.startDay == null && i.startDate)
        await db.update(schema.jobChecklistItems).set({ startDate: addDays(i.startDate, shift), dueDate: i.dueDate ? addDays(i.dueDate, shift) : null }).where(eq(schema.jobChecklistItems.id, i.id));
  await redatePlan(jobId);
  await syncChecklistBookings(jobId, { userId: user.id, skipDates: true });
  await syncJobDates(b, jobId); // widen to any other bookings outside the window
  refresh(slug);
  revalidatePath(`/b/${slug}/jobs/${jobId}`);
  revalidatePath(`/field/${jobId}`);
  return { ok: "Saved. Give checklist items a time and crew to book the hours, or use “Fill the remaining hours”." };
}
