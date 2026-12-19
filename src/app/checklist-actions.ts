"use server";

import { jobQuoteChecks } from "@/lib/quote-check";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, isNotNull, isNull, max, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { canPlan, fieldWork } from "@/lib/field";
import { can, getSession } from "@/lib/session";
import { DAY_PREP_STEPS, SECTIONS, SECTION_ITEM, addSuggestedTimeline, parseSteps, bookedCrewHours, checklistFor, crewOf, crewToSave, fillPlan, hm12, jobWindow, planGaps, planStart, workHoursNeeded, workCrewIds } from "@/lib/checklist";
import { addDays as addDay, atLocal, businessTz, localDay } from "@/lib/calendar";
import { bookingNote, syncChecklistBookings, workedDays } from "@/lib/checklist-bookings";
import { DEFAULT_PREP, usualTravel } from "@/lib/travel";
import { postTeamNote } from "@/lib/team-chat";
import { workStarted } from "@/lib/workflow";
import { afterCompleted, canApprove, canCheck, canConfirm, confirmsBoth, noteIfReady } from "@/lib/job-review";
import { isDone, syncJobPaid } from "@/lib/job-paid";

/*
 * Crew checklist and plan (the checklist is the crew's instructions). Anyone who can open the job
 * ticks items; the office or the job's manager writes the plan: items, dates and times, who.
 */

const { jobChecklistItems: items } = schema;

async function access(jobId: string, edit = false) {
  const w = await fieldWork(jobId);
  if (!w.job || w.job.id !== jobId) throw new Error("Not found.");
  if (edit && !canPlan(w.user, w.job)) throw new Error("Only the office or this job's manager can change the plan.");
  return w;
}

const done = (w: Awaited<ReturnType<typeof access>>) => {
  revalidatePath(`/field/${w.job!.id}`);
  revalidatePath(`/b/${w.business.slug}`, "layout");
};

/** Re-book the crew from the checklist; returns a note for the saved message. */
async function rebook(w: Awaited<ReturnType<typeof access>>) {
  const r = await syncChecklistBookings(w.job!.id, { userId: w.user.id });
  const note = bookingNote(r);
  return note ? ` ${note}` : "";
}

const day = (v: FormDataEntryValue | null) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "")) ? String(v) : null);
const addDays = (d: string, n: number) => new Date(Date.parse(d + "T12:00:00Z") + n * 86400e3).toISOString().slice(0, 10);

const time = (v: FormDataEntryValue | null) => String(v ?? "").trim();
const HALF = /^([01]\d|2[0-3]):(00|30)$/;

/** When an item happens: start date and time, end date and time. Times are 30-minute steps; a time needs a date. */
function timing(form: FormData, p = "") {
  const startDate = day(form.get(p + "startDate"));
  const dueDate = day(form.get(p + "dueDate")) ?? startDate;
  const startTime = time(form.get(p + "startTime")) || null;
  const endTime = time(form.get(p + "endTime")) || null;
  if ((startTime && !HALF.test(startTime)) || (endTime && !HALF.test(endTime))) return { error: "Times go in 30-minute steps (9:00, 9:30…)." };
  if ((startTime || endTime) && !startDate) return { error: "Pick a date for the time." };
  if (startDate && dueDate && dueDate < startDate) return { error: "It ends before it starts." };
  if (startTime && endTime && startDate === dueDate && endTime <= startTime) return { error: "The end time is before the start time." };
  return { startDate, dueDate, startTime, endTime };
}

/** "9", "9:30", "9am", "2:30pm" → "09:00" … (rounded to the half hour). */
function clock(t: string) {
  const m = t.trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  let h = +m[1];
  const min = Math.round(+(m[2] ?? 0) / 30) * 30;
  if (m[3] === "pm" && h < 12) h += 12;
  if (m[3] === "am" && h === 12) h = 0;
  const total = h * 60 + min;
  if (total < 0 || total >= 24 * 60) return null;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/**
 * The crew ticked for an item (form field `name`, several allowed) that belong to this business,
 * stored as "the job's crew minus the unticked" when they're all on the job's work.
 */
async function crewPicked(businessId: string, jobId: string, form: FormData, name = "assigneeIds") {
  const ids = [...new Set(form.getAll(name).map(String).filter((v) => /^[0-9a-f-]{36}$/.test(v)))].slice(0, 20);
  const ok = ids.length ? new Set((await db.select({ id: schema.staffMembers.id }).from(schema.staffMembers).where(and(eq(schema.staffMembers.businessId, businessId), inArray(schema.staffMembers.id, ids)))).map((r) => r.id)) : new Set<string>();
  return crewToSave(ids.filter((id) => ok.has(id)), await workCrewIds(jobId));
}

/** Nothing on the list is ticked off until the office has checked and approved the task list. */
const NOT_APPROVED = "The task list hasn't been approved yet: the office or the job's manager checks it and approves it before work starts.";

/** The office or the job's manager approves the task list: the job can start and the crew can tick items off. */
export async function approveChecklist(jobId: string, form?: FormData) {
  const w = await access(jobId, true);
  if ((await getSession())?.viewer) return;
  // Every task needs its dates and crew before the list is approved (the timeline comes from them).
  const list = await db.select().from(items).where(eq(items.jobId, jobId));
  const gaps = planGaps(list, await workCrewIds(jobId));
  if (!gaps.filled) throw new Error(`${gaps.missing.length} task${gaps.missing.length === 1 ? " still needs" : "s still need"} a date or crew before the list can be approved.`);
  // A plan that differs from the quote (days, crew hours, the customer's dates) is approved only once someone says they've checked it.
  const off = (await jobQuoteChecks(w.business, w.job!, list)).filter((c) => !c.ok);
  if (off.length && form?.get("ackQuote") !== "on") throw new Error("The plan differs from the quote: check the differences and tick that you have before approving.");
  await db.update(schema.jobs).set({ checklistApprovedAt: new Date(), checklistApprovedById: w.user.id }).where(eq(schema.jobs.id, jobId));
  await postTeamNote(w.business.id, { jobId, leadId: w.lead?.id ?? null }, `✓ ${w.user.name} approved the task list. The crew can start and tick items off.${off.length ? ` Checked against the quote: ${off.map((c) => `${c.label.toLowerCase()}: ${c.detail}`).join("; ")}.` : ""}`);
  done(w);
}

/** Re-time the plan so the crew's hours match the quote (days, daily hours, prep, travel and pickups). */
export async function fitPlan(jobId: string, _: FormState): Promise<FormState> {
  const w = await access(jobId, true);
  if (w.job!.checklistApprovedAt) return { error: "Undo the approval first: the plan is locked once it's approved." };
  const { fitPlanToQuote } = await import("@/lib/plan-fit");
  const r = await fitPlanToQuote(jobId, { userId: w.user.id });
  if ("error" in r) return { error: r.error ?? "Couldn't fit the plan." };
  done(w);
  return { ok: `Fitted to the quote: ${r.hours} on-site crew hours over ${r.days} day${r.days === 1 ? "" : "s"} for ${r.crew} ${r.crew === 1 ? "person" : "people"}, ${hm12(r.from)} – ${hm12(r.to)}. Change anything as needed.` };
}

/** Take the approval back (e.g. to rework the list before anything is done). */
export async function unapproveChecklist(jobId: string) {
  const w = await access(jobId, true);
  const [ticked] = await db.select({ id: items.id }).from(items).where(and(eq(items.jobId, jobId), isNotNull(items.doneAt))).limit(1);
  if (ticked || w.job!.status !== "scheduled") return;
  // The plan is being reworked: the customer gets the new schedule to confirm once it's approved again.
  await db.update(schema.jobs).set({ checklistApprovedAt: null, checklistApprovedById: null, scheduleSentAt: null, scheduleConfirmedAt: null }).where(eq(schema.jobs.id, jobId));
  done(w);
}

/** Tick or untick an item (with an optional note, e.g. "customer changed it to the east wall"). */
export async function toggleItem(jobId: string, itemId: string, form: FormData) {
  const w = await access(jobId);
  const [it] = await db.select().from(items).where(and(eq(items.id, itemId), eq(items.jobId, jobId)));
  if (!it) return;
  if (!it.doneAt && !w.job!.checklistApprovedAt) throw new Error(NOT_APPROVED);
  const note = String(form.get("note") ?? "").trim().slice(0, 500);
  await db
    .update(items)
    .set(it.doneAt ? { doneAt: null, doneById: null } : { doneAt: new Date(), doneById: (await getSession())?.viewer ? null : w.user.id, returnedAt: null, ...(note ? { note } : {}) })
    .where(eq(items.id, itemId));
  if (!it.doneAt) {
    await workStarted(w.business, w.job!, w.user.id); // the first tick: In progress, and the customer gets the link to follow it
    await noteIfReady(w.business, w.job!, w.lead?.id ?? null);
  }
  // Un-ticking an item after the manager's check: the work needs checking again.
  else if (w.job!.reviewedAt && !isDone(w.job!.status)) await db.update(schema.jobs).set(UNCHECKED).where(eq(schema.jobs.id, jobId));
  done(w);
}

/**
 * Sign off an item: when it was finished (the crew's local time, "2026-12-11T14:30"), photos of the
 * finished work (uploaded first to /api/job-photos) and a note. Posted to the job's team chat.
 * Signing off again (e.g. to add photos) keeps the earlier photos.
 */
export async function signOffItem(jobId: string, itemId: string, input: { finishedAt: string; photoIds: string[]; note: string; stepsTicked?: number }): Promise<FormState> {
  const w = await access(jobId);
  const [it] = await db.select().from(items).where(and(eq(items.id, itemId), eq(items.jobId, jobId)));
  if (!it) return { error: "That item is gone. Refresh the page." };
  if (!w.job!.checklistApprovedAt) return { error: NOT_APPROVED };
  // Every step under the item is gone through before it's checked off.
  const left = it.doneAt ? 0 : (it.steps ?? []).length - Math.max(0, Number(input.stepsTicked) || 0);
  if (left > 0) return { error: `Tick the ${left} step${left === 1 ? "" : "s"} left on the list first.` };
  const tz = businessTz(w.business);
  const m = String(input.finishedAt ?? "").match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/);
  if (!m) return { error: "Pick the date and time it was finished." };
  const at = atLocal(m[1], m[2], tz);
  if (Number.isNaN(at.getTime())) return { error: "Pick the date and time it was finished." };
  if (at.getTime() > Date.now() + 15 * 60e3) return { error: "The finish time is in the future." };
  if (at.getTime() < Date.now() - 365 * 864e5) return { error: "The finish time is more than a year ago." };
  const asked = [...new Set((input.photoIds ?? []).map(String).filter((v) => /^[0-9a-f-]{36}$/.test(v)))].slice(0, 12);
  const photos = asked.length
    ? (await db.update(schema.jobPhotos).set({ kind: "signoff" }).where(and(eq(schema.jobPhotos.jobId, jobId), inArray(schema.jobPhotos.id, asked), isNull(schema.jobPhotos.updateId))).returning({ id: schema.jobPhotos.id })).map((p) => p.id)
    : [];
  const note = String(input.note ?? "").trim().slice(0, 500);
  const viewer = (await getSession())?.viewer;
  await db
    .update(items)
    .set({ doneAt: at, doneById: viewer ? null : w.user.id, note: note || it.note, photoIds: [...new Set([...(it.photoIds ?? []), ...photos])], returnedAt: null })
    .where(eq(items.id, itemId));
  const when = at.toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const pics = photos.length ? ` with ${photos.length} photo${photos.length === 1 ? "" : "s"}` : "";
  await postTeamNote(w.business.id, { jobId, leadId: w.lead?.id ?? null }, `✓ ${viewer ? "Someone" : w.user.name} signed off "${it.label}" (finished ${when})${pics}.${note ? ` Note: ${note}` : ""}`);
  await workStarted(w.business, w.job!, w.user.id);
  if (!it.doneAt) await noteIfReady(w.business, w.job!, w.lead?.id ?? null);
  done(w);
  revalidatePath("/chat");
  return { ok: `Signed off${pics}.` };
}

/* ---------- two checks: the manager checks the work, the owner confirms it's done ---------- */

const UNCHECKED = { reviewedAt: null, reviewedById: null, reviewNote: null };
const UNCONFIRMED = { confirmedAt: null, confirmedById: null, confirmNote: null };

async function reviewer(jobId: string, may: (w: Awaited<ReturnType<typeof access>>) => boolean, who: string) {
  const w = await access(jobId);
  if ((await getSession())?.viewer) throw new Error("You're previewing another role. Sign in as yourself to check the work.");
  if (!may(w)) throw new Error(who);
  return w;
}
const approver = (jobId: string) => reviewer(jobId, (w) => canApprove(w.user, w.job!), "Only this job's managers or an owner can check the work.");

async function openItems(jobId: string) {
  const list = await db.select({ doneAt: items.doneAt }).from(items).where(eq(items.jobId, jobId));
  return list.filter((i) => !i.doneAt).length;
}
const openError = (open: number, what: string) =>
  ({ error: `${open} checklist item${open === 1 ? " isn't" : "s aren't"} done. Send ${open === 1 ? "it" : "them"} back to the crew, or tick “${what}”.` });
const notTicked = (open: number) => (open ? ` (${open} item${open === 1 ? "" : "s"} not ticked.)` : "");

/** Send an item back to the crew: it's un-ticked, with what to fix. The work needs checking again. */
export async function sendBackItem(jobId: string, itemId: string, _: FormState, form: FormData): Promise<FormState> {
  const w = await approver(jobId);
  const why = String(form.get("why") ?? "").trim().slice(0, 500);
  if (!why) return { error: "Say what needs fixing." };
  const [it] = await db.select().from(items).where(and(eq(items.id, itemId), eq(items.jobId, jobId)));
  if (!it) return { error: "That item is gone. Refresh the page." };
  if (!w.job!.checklistApprovedAt) return { error: NOT_APPROVED };
  await db.update(items).set({ doneAt: null, doneById: null, returnedAt: new Date(), returnedNote: why, returnedById: w.user.id }).where(eq(items.id, itemId));
  await db.update(schema.jobs).set({ ...UNCHECKED, ...UNCONFIRMED, ...(isDone(w.job!.status) ? { status: "in_progress" as const, closedAt: null } : {}) }).where(eq(schema.jobs.id, jobId));
  await postTeamNote(w.business.id, { jobId, leadId: w.lead?.id ?? null }, `↩️ ${w.user.name} sent back "${it.label}": ${why}`);
  done(w);
  revalidatePath("/chat");
  return { ok: "Sent back to the crew." };
}

/** Step 1: the manager has checked the work. Next, the owner confirms the job is done. */
export async function checkWork(jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const w = await reviewer(jobId, (w) => canCheck(w.user, w.job!), "Only this job's managers can check the work.");
  const job = w.job!;
  if (isDone(job.status)) return { error: "This job is already complete." };
  if (job.reviewedAt) return { error: "The work is already checked. It's waiting for the owner to confirm." };
  const open = await openItems(jobId);
  if (open && form.get("anyway") !== "on") return openError(open, "Mark it checked anyway");
  const note = String(form.get("note") ?? "").trim().slice(0, 1000) || null;
  await db.update(schema.jobs).set({ reviewedAt: new Date(), reviewedById: w.user.id, reviewNote: note }).where(eq(schema.jobs.id, jobId));
  await postTeamNote(w.business.id, { jobId, leadId: w.lead?.id ?? null }, `🔎 ${w.user.name} checked the work.${notTicked(open)}${note ? ` ${note}` : ""} Waiting for the owner to confirm the job is done.`);
  done(w);
  revalidatePath("/chat");
  return { ok: "Work checked. The owner confirms the job is done next." };
}

/**
 * Step 2: the owner confirms the job is done and completes it (the customer gets the completed
 * message and review link). Needs the manager's check first, unless the owner manages the job
 * (or nobody does), or ticks "without the manager's check".
 */
export async function completeJob(jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const w = await reviewer(jobId, (w) => canConfirm(w.user), "Only an owner can confirm the job is done.");
  const job = w.job!;
  if (isDone(job.status)) return { error: "This job is already complete." };
  const both = confirmsBoth(w.user, job);
  const skip = !job.reviewedAt && !both;
  if (skip && form.get("skip") !== "on") return { error: "The manager hasn't checked the work yet. Wait for their check, or tick “Without the manager's check”." };
  const open = await openItems(jobId);
  if (open && form.get("anyway") !== "on") return openError(open, "Complete anyway");
  const note = String(form.get("note") ?? "").trim().slice(0, 1000) || null;
  const today = localDay(new Date(), businessTz(w.business));
  const now = new Date();
  await db
    .update(schema.jobs)
    .set({ status: "completed", endDate: today, confirmedAt: now, confirmedById: w.user.id, confirmNote: note, ...(job.reviewedAt ? {} : { reviewedAt: both ? now : null, reviewedById: both ? w.user.id : null }) })
    .where(eq(schema.jobs.id, jobId));
  const how = job.reviewedAt ? "confirmed the job is done" : both ? "checked the work and confirmed the job is done" : "confirmed the job is done without the manager's check";
  await postTeamNote(w.business.id, { jobId, leadId: w.lead?.id ?? null }, `✅ ${w.user.name} ${how}. Job complete.${notTicked(open)}${note ? ` ${note}` : ""}`);
  const inv = await afterCompleted(w.business, jobId, w.user.id);
  const paid = await syncJobPaid(jobId); // already paid in full: straight to Closed
  done(w);
  revalidatePath("/chat");
  revalidatePath("/");
  const bill = inv ? ` ${inv.summary}, and it's on their project page.` : "";
  return { ok: `Job complete${paid?.closed ? " and fully paid, so it's Closed" : ""}. The customer gets the completed message and review link (if those are on in Workflow).${bill}` };
}

/** Undo the manager's check (before the owner confirms). */
export async function uncheckWork(jobId: string) {
  const w = await approver(jobId);
  if (isDone(w.job!.status) || !w.job!.reviewedAt) return;
  await db.update(schema.jobs).set(UNCHECKED).where(eq(schema.jobs.id, jobId));
  await postTeamNote(w.business.id, { jobId, leadId: w.lead?.id ?? null }, `${w.user.name} took back the manager's check.`);
  done(w);
}

/** Undo a completion: back to In progress, both checks cleared. */
export async function reopenJob(jobId: string) {
  const w = await approver(jobId);
  await db.update(schema.jobs).set({ status: "in_progress", closedAt: null, ...UNCHECKED, ...UNCONFIRMED }).where(eq(schema.jobs.id, jobId));
  await postTeamNote(w.business.id, { jobId, leadId: w.lead?.id ?? null }, `${w.user.name} reopened the job.`);
  done(w);
}

/**
 * Add one item, or write out a whole plan: one item per line. "Day 2: Prime walls" or
 * "Day 3-4: Paint living room" puts it on those days of the job (day 1 = the job's start date).
 */
export async function addItems(jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const w = await access(jobId, true);
  const section = (SECTIONS as readonly string[]).includes(String(form.get("section"))) ? String(form.get("section")) : "Scope";
  const text = String(form.get("label") ?? "").slice(0, 10000);
  const detail = String(form.get("detail") ?? "").trim().slice(0, 1000) || null;
  const t = timing(form);
  if ("error" in t) return { error: t.error };
  const crew = await crewPicked(w.business.id, jobId, form);
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 100);
  if (!lines.length) return { error: "Write what needs doing." };
  await checklistFor(w.job!); // make sure the default list exists first, so it isn't skipped later
  const base = planStart(w.job!, localDay(new Date(), businessTz(w.business)));
  const [{ top }] = await db.select({ top: max(items.position) }).from(items).where(eq(items.jobId, jobId));
  let pos = (top ?? 0) + 10;
  const rows = lines.map((l) => {
    // "Day 2: …", "Day 2-3: …", "Day 1 9am-11am: …"
    const m = l.match(/^day\s*(\d{1,3})(?:\s*(?:-|–|to)\s*(\d{1,3}))?(?:\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:-|–|to)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?))?\s*[:.\-–]\s*(.+)$/i);
    const from = m ? Math.max(1, +m[1]) : 0;
    const to = m ? Math.max(from, +(m[2] ?? m[1])) : 0;
    let [st, et] = m && m[3] ? [clock(m[3]), clock(m[4])] : [null, null];
    // "9-11am": the am/pm on the end applies to the start too.
    if (m?.[3] && !/[ap]m/i.test(m[3]) && /pm/i.test(m[4]) && st && et && st > et) st = clock(m[3] + "pm");
    if (st && et && from === to && et <= st) et = null;
    return {
      jobId,
      section,
      label: (m ? m[5] : l).replace(/^\s*([-*•·]|\[ ?\])\s*/, "").slice(0, 300),
      detail: lines.length === 1 ? detail : null,
      steps: lines.length === 1 ? parseSteps(String(form.get("steps") ?? "")) : [],
      startDate: m ? addDays(base, from - 1) : t.startDate,
      dueDate: m ? addDays(base, to - 1) : t.dueDate,
      startTime: m ? st : t.startTime,
      endTime: m ? et : t.endTime,
      // "Day 2" lines move with the job's start date.
      startDay: m ? from : null,
      endDay: m ? to : null,
      ...crew,
      position: (pos += 10),
    };
  });
  await db.insert(items).values(rows);
  const note = await rebook(w);
  done(w);
  return { ok: (rows.length === 1 ? "Added." : `Added ${rows.length} items.`) + note };
}

/** Change an item: wording, specifics, dates, who. */
export async function updateItem(jobId: string, itemId: string, _: FormState, form: FormData): Promise<FormState> {
  const w = await access(jobId, true);
  const label = String(form.get("label") ?? "").trim().slice(0, 300);
  if (!label) return { error: "The item needs a description." };
  const t = timing(form);
  if ("error" in t) return { error: t.error };
  const { startDate: start, dueDate: due } = t;
  const section = (SECTIONS as readonly string[]).includes(String(form.get("section"))) ? String(form.get("section")) : undefined;
  const [was] = await db.select({ startDate: items.startDate, dueDate: items.dueDate }).from(items).where(and(eq(items.id, itemId), eq(items.jobId, jobId)));
  // Dates picked by hand stay put (they no longer follow the job's start date).
  const moved = !was || was.startDate !== start || was.dueDate !== due;
  await db
    .update(items)
    .set({ ...(moved ? { startDay: null, endDay: null } : {}), label, detail: String(form.get("detail") ?? "").trim().slice(0, 1000) || null, ...(form.has("steps") ? { steps: parseSteps(String(form.get("steps"))) } : {}), ...t, ...(await crewPicked(w.business.id, jobId, form)), ...(section ? { section } : {}) })
    .where(and(eq(items.id, itemId), eq(items.jobId, jobId)));
  const note = await rebook(w);
  done(w);
  return { ok: "Saved." + note };
}

export async function removeItem(jobId: string, itemId: string) {
  const w = await access(jobId, true);
  await db.delete(items).where(and(eq(items.id, itemId), eq(items.jobId, jobId)));
  await rebook(w);
  done(w);
}

/**
 * Save the whole list at once (the "Edit as a list" table): each row's wording, section, dates,
 * times and who; ticked "remove" rows go; filled-in blank rows are added.
 */
export async function saveList(jobId: string, _: FormState, form: FormData): Promise<FormState> {
  // The manager's notes on an item (colour, product, where exactly): shown to the crew under it.
  const notes = (p: string) => ({
    ...(form.has(p + "detail") ? { detail: String(form.get(p + "detail") ?? "").trim().slice(0, 1000) || null } : {}),
    ...(form.has(p + "steps") ? { steps: parseSteps(String(form.get(p + "steps"))) } : {}),
  });
  const w = await access(jobId, true);
  const have = await db.select().from(items).where(eq(items.jobId, jobId));
  const staffIds = new Set((await db.select({ id: schema.staffMembers.id }).from(schema.staffMembers).where(eq(schema.staffMembers.businessId, w.business.id))).map((r) => r.id));
  const workCrew = await workCrewIds(jobId);
  const who = (p: string) => crewToSave([...new Set(form.getAll(p + "assigneeIds").map(String))].filter((id) => staffIds.has(id)).slice(0, 20), workCrew);
  const sec = (v: FormDataEntryValue | null, was = "Scope") => ((SECTIONS as readonly string[]).includes(String(v)) ? String(v) : was);
  const updates: { id: string; set: Partial<typeof items.$inferInsert> }[] = [];
  const removes: string[] = [];
  let n = 0;
  for (const it of have) {
    n++;
    const p = `l_${it.id}_`;
    if (form.get(p + "label") === null) continue; // not on the form (added since it was opened)
    if (form.get(p + "remove") === "on") { removes.push(it.id); continue; }
    const label = String(form.get(p + "label") ?? "").replace(/\s*\n\s*/g, " ").trim().slice(0, 300);
    if (!label) return { error: `Row ${n} needs a description (or tick Remove). Nothing saved.` };
    const t = timing(form, p);
    if ("error" in t) return { error: `“${label.slice(0, 40)}”: ${t.error} Nothing saved.` };
    const set = { label, section: sec(form.get(p + "section"), it.section), ...who(p), ...t, ...notes(p) };
    const moved = it.startDate !== t.startDate || it.dueDate !== t.dueDate;
    if (Object.entries(set).some(([k, v]) => JSON.stringify((it as Record<string, unknown>)[k] ?? null) !== JSON.stringify(v))) updates.push({ id: it.id, set: { ...set, ...(moved ? { startDay: null, endDay: null } : {}) } });
  }
  const [{ top }] = await db.select({ top: max(items.position) }).from(items).where(eq(items.jobId, jobId));
  let pos = top ?? 0;
  const adds: (typeof items.$inferInsert)[] = [];
  for (let k = 0; k < 20; k++) {
    const p = `n_${k}_`;
    const label = String(form.get(p + "label") ?? "").replace(/\s*\n\s*/g, " ").trim().slice(0, 300);
    if (!label) continue;
    const t = timing(form, p);
    if ("error" in t) return { error: `“${label.slice(0, 40)}”: ${t.error} Nothing saved.` };
    adds.push({ jobId, label, section: sec(form.get(p + "section")), ...who(p), ...t, ...notes(p), position: (pos += 10) });
  }
  if (!updates.length && !removes.length && !adds.length) return { ok: "No changes." };
  await db.transaction(async (tx) => {
    for (const u of updates) await tx.update(items).set(u.set).where(and(eq(items.id, u.id), eq(items.jobId, jobId)));
    for (const id of removes) await tx.delete(items).where(and(eq(items.id, id), eq(items.jobId, jobId)));
    if (adds.length) await tx.insert(items).values(adds);
  });
  const note = await rebook(w);
  done(w);
  const parts = [updates.length && `${updates.length} changed`, adds.length && `${adds.length} added`, removes.length && `${removes.length} removed`].filter(Boolean);
  return { ok: `Saved: ${parts.join(", ")}.${note}` };
}

/** Put the undated items on the timeline by section, so every item shows on the Gantt chart. */
export async function fillTimeline(jobId: string, _: FormState): Promise<FormState> {
  const w = await access(jobId, true);
  const n = await fillPlan(w.job!, localDay(new Date(), businessTz(w.business)));
  await rebook(w);
  done(w);
  return { ok: n ? `Put ${n} item${n === 1 ? "" : "s"} on the timeline. Change any times or people as needed.` : "Everything is already on the timeline." };
}

/** Use this job's list (minus its job-specific scope) as the starting list for new jobs. */
export async function saveAsTemplate(jobId: string, _: FormState): Promise<FormState> {
  const w = await access(jobId, true);
  if (!can(w.user, "manage_business")) return { error: "Only an owner or manager can change the default checklist." };
  const list = await db.select().from(items).where(and(eq(items.jobId, jobId), ne(items.section, "Scope"))).orderBy(items.position);
  await db
    .update(schema.businesses)
    .set({ checklistTemplate: list.map((i) => ({ section: i.section, label: i.label, ...(i.detail ? { detail: i.detail } : {}), ...(i.steps?.length ? { steps: i.steps } : {}) })) })
    .where(eq(schema.businesses.id, w.business.id));
  done(w);
  return { ok: `New ${w.business.name} jobs will start with these ${list.length} items (plus each job's own scope).` };
}

/** Add the suggested timeline (materials, prep, travel, work days, finish) to a job that doesn't have one. */
export async function addTimeline(jobId: string, _: FormState): Promise<FormState> {
  const w = await access(jobId, true);
  const rows = await addSuggestedTimeline(w.job!, localDay(new Date(), businessTz(w.business)));
  await rebook(w);
  done(w);
  return { ok: `Added ${rows.length} timeline items. Change any dates or people as needed.` };
}

const HALF_T = /^([01]\d|2[0-3]):(00|30)$/;
const toHm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/**
 * Fill the remaining crew hours: daily "Work" items for the people picked, on the free days
 * between the job's dates (start time, hours a day, weekends or not), with prep and travel before
 * each day. They book the crew like any other checklist item.
 */
export async function fillHours(jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const w = await access(jobId, true);
  const job = w.job!;
  const tz = businessTz(w.business);
  const need = await workHoursNeeded(job);
  if (!need) return { error: "Set the work hours needed first (or add labour to the quote)." };
  const booked = await bookedCrewHours(w.business, jobId);
  let left = need.hours - booked;
  if (left < 0.5) return { error: "All the work hours are already assigned." };
  const picked = await db.select({ id: schema.staffMembers.id }).from(schema.staffMembers).where(and(eq(schema.staffMembers.businessId, w.business.id), inArray(schema.staffMembers.id, form.getAll("who").map(String).filter((v) => /^[0-9a-f-]{36}$/.test(v)))));
  const staff = form.getAll("who").map(String).filter((id) => picked.some((p) => p.id === id));
  if (!staff.length) return { error: "Tick who to assign." };
  const start = String(form.get("start") ?? "08:00");
  if (!HALF_T.test(start)) return { error: "Pick a start time." };
  const perDay = Math.min(14, Math.max(0.5, Math.round(Number(form.get("perDay")) * 2) / 2 || 8));
  const skipWeekends = form.get("skipWeekends") === "on";
  const travel = form.get("travel") === "on";
  const { from, to } = jobWindow(job, await db.select().from(items).where(eq(items.jobId, jobId)), localDay(new Date(), tz));
  const busy = await workedDays(jobId, tz);
  const s0 = +start.slice(0, 2) * 60 + +start.slice(3);
  const cap = Math.min(perDay * 60, 22 * 60 - s0);
  const what = job.name.split(" – ")[0];
  const list = await db.select().from(items).where(eq(items.jobId, jobId));
  const [{ top }] = await db.select({ top: max(items.position) }).from(items).where(eq(items.jobId, jobId));
  let pos = top ?? 0;
  const go = travel ? (await usualTravel(w.business.id, jobId)).minutes : 0;
  const adds: (typeof items.$inferInsert)[] = [];
  let daysUsed = 0;
  for (let d = from; d <= to && left >= 0.5; d = addDay(d, 1)) {
    if (skipWeekends && [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay())) continue;
    // Same hours for everyone free that day → one item with all of them.
    const groups = new Map<number, string[]>();
    for (const id of staff) {
      if (left < 0.5 || busy.has(`${id}|${d}`)) continue;
      const m = Math.min(cap, Math.floor(left * 2) * 30);
      if (m < 30) continue;
      groups.set(m, [...(groups.get(m) ?? []), id]);
      left -= m / 60;
    }
    if (!groups.size) continue;
    daysUsed++;
    for (const [m, ids] of groups)
      adds.push({ jobId, section: "Scope", label: `Work: ${what}`, startDate: d, dueDate: d, startTime: start, endTime: toHm(s0 + m), assigneeIds: ids, assigneeId: ids[0], position: (pos += 10) });
    if (travel) {
      const crew = [...groups.values()].flat();
      const t0 = s0 - go;
      const p0 = t0 - DEFAULT_PREP;
      const today = list.filter((i) => i.startDate === d && !i.doneAt);
      if (p0 < 0) continue;
      // One "Prep and travel" a day (load the truck, drive, set up): the day's own one, if any, moves to just before the work.
      const has = today.find((i) => /^\s*(prep|load|travel)/i.test(i.label) && i.section !== "Scope");
      if (has) {
        if (!crewOf(has).length) await db.update(items).set({ startTime: toHm(p0), endTime: toHm(s0) }).where(eq(items.id, has.id));
      } else adds.push({ jobId, section: "Prep", label: SECTION_ITEM.Prep, steps: [...DAY_PREP_STEPS], startDate: d, dueDate: d, startTime: toHm(p0), endTime: toHm(s0), assigneeIds: crew, assigneeId: crew[0], position: (pos += 10) });
    }
  }
  if (!adds.some((a) => a.label!.startsWith("Work:"))) return { error: "No free days left between the job's dates for them. Tick more crew, allow weekends or widen the dates." };
  await db.insert(items).values(adds);
  const note = await rebook(w);
  done(w);
  const rest = left >= 0.5 ? ` ${Math.round(left * 10) / 10} h still don't fit: tick more crew, more hours a day, weekends or widen the dates.` : "";
  return { ok: `Planned the work over ${daysUsed} day${daysUsed === 1 ? "" : "s"}.${rest}${note}` };
}
