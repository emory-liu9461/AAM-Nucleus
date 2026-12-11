"use server";

import { revalidatePath } from "next/cache";
import { and, eq, max, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { canPlan, fieldWork } from "@/lib/field";
import { can, getSession, isCrew } from "@/lib/session";
import { SECTIONS, addSuggestedTimeline, checklistFor, planStart } from "@/lib/checklist";
import { localDay } from "@/lib/calendar";
import { businessTz } from "@/lib/calendar";

/*
 * Crew checklist and plan. Anyone who can open the job (the crew on it, the office) ticks items;
 * only the office (not the Crew role) writes the plan: items, dates, who, and the instructions.
 */

const { jobChecklistItems: items, jobs } = schema;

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

const day = (v: FormDataEntryValue | null) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "")) ? String(v) : null);
const addDays = (d: string, n: number) => new Date(Date.parse(d + "T12:00:00Z") + n * 86400e3).toISOString().slice(0, 10);

async function staffOk(businessId: string, id: string | null) {
  if (!id) return null;
  const [s] = await db.select({ id: schema.staffMembers.id }).from(schema.staffMembers).where(and(eq(schema.staffMembers.id, id), eq(schema.staffMembers.businessId, businessId)));
  return s?.id ?? null;
}

/** Tick or untick an item (with an optional note, e.g. "customer changed it to the east wall"). */
export async function toggleItem(jobId: string, itemId: string, form: FormData) {
  const w = await access(jobId);
  const [it] = await db.select().from(items).where(and(eq(items.id, itemId), eq(items.jobId, jobId)));
  if (!it) return;
  const note = String(form.get("note") ?? "").trim().slice(0, 500);
  await db
    .update(items)
    .set(it.doneAt ? { doneAt: null, doneById: null } : { doneAt: new Date(), doneById: (await getSession())?.viewer ? null : w.user.id, ...(note ? { note } : {}) })
    .where(eq(items.id, itemId));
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
  const start = day(form.get("startDate"));
  const due = day(form.get("dueDate")) ?? start;
  if (start && due && due < start) return { error: "The due date is before the start date." };
  const assigneeId = await staffOk(w.business.id, String(form.get("assigneeId") ?? "") || null);
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 100);
  if (!lines.length) return { error: "Write what needs doing." };
  await checklistFor(w.job!); // make sure the default list exists first, so it isn't skipped later
  const base = planStart(w.job!, localDay(new Date(), businessTz(w.business)));
  const [{ top }] = await db.select({ top: max(items.position) }).from(items).where(eq(items.jobId, jobId));
  let pos = (top ?? 0) + 10;
  const rows = lines.map((l) => {
    const m = l.match(/^day\s*(\d{1,3})(?:\s*(?:-|–|to)\s*(\d{1,3}))?\s*[:.\-–]\s*(.+)$/i);
    const from = m ? Math.max(1, +m[1]) : 0;
    const to = m ? Math.max(from, +(m[2] ?? m[1])) : 0;
    return {
      jobId,
      section,
      label: (m ? m[3] : l).replace(/^\s*([-*•·]|\[ ?\])\s*/, "").slice(0, 300),
      detail: lines.length === 1 ? detail : null,
      startDate: m ? addDays(base, from - 1) : start,
      dueDate: m ? addDays(base, to - 1) : due,
      // "Day 2" lines move with the job's start date.
      startDay: m ? from : null,
      endDay: m ? to : null,
      assigneeId,
      position: (pos += 10),
    };
  });
  await db.insert(items).values(rows);
  done(w);
  return { ok: rows.length === 1 ? "Added." : `Added ${rows.length} items.` };
}

/** Change an item: wording, specifics, dates, who. */
export async function updateItem(jobId: string, itemId: string, _: FormState, form: FormData): Promise<FormState> {
  const w = await access(jobId, true);
  const label = String(form.get("label") ?? "").trim().slice(0, 300);
  if (!label) return { error: "The item needs a description." };
  const start = day(form.get("startDate"));
  const due = day(form.get("dueDate")) ?? start;
  if (start && due && due < start) return { error: "The due date is before the start date." };
  const section = (SECTIONS as readonly string[]).includes(String(form.get("section"))) ? String(form.get("section")) : undefined;
  const [was] = await db.select({ startDate: items.startDate, dueDate: items.dueDate }).from(items).where(and(eq(items.id, itemId), eq(items.jobId, jobId)));
  // Dates picked by hand stay put (they no longer follow the job's start date).
  const moved = !was || was.startDate !== start || was.dueDate !== due;
  await db
    .update(items)
    .set({ ...(moved ? { startDay: null, endDay: null } : {}), label, detail: String(form.get("detail") ?? "").trim().slice(0, 1000) || null, startDate: start, dueDate: due, assigneeId: await staffOk(w.business.id, String(form.get("assigneeId") ?? "") || null), ...(section ? { section } : {}) })
    .where(and(eq(items.id, itemId), eq(items.jobId, jobId)));
  done(w);
  return { ok: "Saved." };
}

export async function removeItem(jobId: string, itemId: string) {
  const w = await access(jobId, true);
  await db.delete(items).where(and(eq(items.id, itemId), eq(items.jobId, jobId)));
  done(w);
}

/** Direct instructions for the crew, shown at the top of the job. */
export async function saveInstructions(jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const w = await access(jobId, true);
  await db.update(jobs).set({ crewInstructions: String(form.get("instructions") ?? "").trim().slice(0, 5000) || null }).where(eq(jobs.id, jobId));
  done(w);
  return { ok: "Saved. The crew sees this at the top of the job." };
}

/** Use this job's list (minus its job-specific scope) as the starting list for new jobs. */
export async function saveAsTemplate(jobId: string, _: FormState): Promise<FormState> {
  const w = await access(jobId, true);
  if (!can(w.user, "manage_business")) return { error: "Only an owner or manager can change the default checklist." };
  const list = await db.select().from(items).where(and(eq(items.jobId, jobId), ne(items.section, "Scope"))).orderBy(items.position);
  await db
    .update(schema.businesses)
    .set({ checklistTemplate: list.map((i) => ({ section: i.section, label: i.label, ...(i.detail ? { detail: i.detail } : {}) })) })
    .where(eq(schema.businesses.id, w.business.id));
  done(w);
  return { ok: `New ${w.business.name} jobs will start with these ${list.length} items (plus each job's own scope).` };
}

/** Add the suggested timeline (materials, prep, travel, work days, finish) to a job that doesn't have one. */
export async function addTimeline(jobId: string, _: FormState): Promise<FormState> {
  const w = await access(jobId, true);
  const rows = await addSuggestedTimeline(w.job!, localDay(new Date(), businessTz(w.business)));
  done(w);
  return { ok: `Added ${rows.length} timeline items. Change any dates or people as needed.` };
}
