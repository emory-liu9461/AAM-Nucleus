"use server";

import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Recurring } from "@/db/schema";
import { requireBusiness } from "@/lib/session";
import { atLocal, businessTz, localDay } from "@/lib/calendar";
import { dollarsToCents } from "@/lib/format";
import { clearUpcoming, fillSeries } from "@/lib/recurring";
import { postTeamNote } from "@/lib/team-chat";

type State = { error?: string; ok?: string } | null;
const { jobs, businesses, scheduleEvents } = schema;

/** Business setting: offer recurring service. */
export async function setRecurringOffered(slug: string, _: State, form: FormData) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const [cur] = await db.select({ w: businesses.workflowSettings }).from(businesses).where(eq(businesses.id, b.id));
  const on = form.get("recurring") === "on";
  await db.update(businesses).set({ workflowSettings: { ...cur?.w, recurring: on } }).where(eq(businesses.id, b.id));
  revalidatePath(`/b/${slug}`, "layout");
  return { ok: on ? "Recurring service is on. Set it up on a job's page." : "Recurring service is off." };
}

async function loadJob(slug: string, jobId: string) {
  const { business: b, user } = await requireBusiness(slug);
  const [job] = await db.select().from(jobs).where(and(eq(jobs.id, jobId), eq(jobs.businessId, b.id)));
  if (!job) throw new Error("Job not found");
  return { b, user, job };
}

/** Set up or change a job's repeating visits. Upcoming visits are rebuilt from the new plan. */
export async function saveRecurring(slug: string, jobId: string, _: State, form: FormData) {
  const { b, job } = await loadJob(slug, jobId);
  const every = Number(form.get("every"));
  if (![1, 2, 4].includes(every)) return { error: "Pick how often." };
  const firstDate = String(form.get("firstDate") ?? "");
  const time = String(form.get("time") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(firstDate)) return { error: "Pick the first visit's date." };
  if (!/^\d{2}:\d{2}$/.test(time)) return { error: "Pick a start time." };
  const minutes = Math.round(Number(form.get("hours")) * 60);
  if (!(minutes >= 15 && minutes <= 12 * 60)) return { error: "How long is a visit? (between 0.25 and 12 hours)" };
  const until = String(form.get("until") ?? "");
  if (until && (!/^\d{4}-\d{2}-\d{2}$/.test(until) || until < firstDate)) return { error: "The end date must be after the first visit." };
  const billing = (["visit", "month", "none"] as const).find((x) => x === form.get("billing")) ?? "visit";
  const perVisit = dollarsToCents(form.get("perVisit"));
  if (billing !== "none" && perVisit <= 0) return { error: "Enter the price per visit, or choose to bill by hand." };
  const staffIds = form.getAll("staff").map(String).filter((x) => /^[0-9a-f-]{36}$/.test(x));
  const prev = job.recurring;
  const r: Recurring = {
    every: every as Recurring["every"], firstDate, time, minutes, perVisit, billing, until: until || undefined, staffIds,
    skipped: prev?.skipped?.filter((d) => !prev.moved?.includes(d)), billedTo: prev?.billedTo,
  };
  await clearUpcoming(job.id);
  const first = !prev;
  // A new plan: what's billed so far is the contract, and each billed visit adds to it.
  const contract = first
    ? Number((await db.execute(sql`select coalesce(sum(coalesce(subtotal, amount)), 0)::int as n from invoices where job_id = ${job.id} and status <> 'void'`))[0]?.n ?? 0)
    : job.contractValue;
  await db.update(jobs).set({ recurring: r, contractValue: contract, ...(job.status === "completed" ? { status: "in_progress" as const } : {}) }).where(eq(jobs.id, job.id));
  const made = await fillSeries(b, { ...job, recurring: r });
  await postTeamNote(b.id, { jobId: job.id, leadId: job.leadId }, `🔁 Recurring service ${first ? "set up" : "changed"}: ${made} visit${made === 1 ? "" : "s"} on the schedule for the next 8 weeks.`);
  revalidatePath(`/b/${slug}`, "layout");
  return { ok: `Saved. ${made} upcoming visit${made === 1 ? " is" : "s are"} on the schedule (8 weeks ahead, topped up daily).` };
}

/** Skip one visit (holiday, customer away): it comes off the schedule and isn't billed. */
export async function skipVisit(slug: string, jobId: string, eventId: string) {
  const { b, job } = await loadJob(slug, jobId);
  const [ev] = await db.select().from(scheduleEvents).where(and(eq(scheduleEvents.id, eventId), eq(scheduleEvents.jobId, job.id), eq(scheduleEvents.recurring, true)));
  if (!ev || !job.recurring) return;
  const day = localDay(ev.startsAt, businessTz(b));
  await db.delete(scheduleEvents).where(eq(scheduleEvents.id, ev.id));
  await db.update(jobs).set({ recurring: { ...job.recurring, skipped: [...new Set([...(job.recurring.skipped ?? []), day])].sort().slice(-200) } }).where(eq(jobs.id, job.id));
  revalidatePath(`/b/${slug}`, "layout");
}

/** Pause (keep the plan, clear upcoming visits), resume, or stop for good. */
export async function setRecurringState(slug: string, jobId: string, state: "pause" | "resume" | "stop") {
  const { b, job } = await loadJob(slug, jobId);
  if (!job.recurring) return;
  if (state !== "resume") await clearUpcoming(job.id);
  const r: Recurring = { ...job.recurring, paused: state === "pause", stoppedAt: state === "stop" ? new Date().toISOString() : undefined, filledTo: undefined };
  await db.update(jobs).set({ recurring: r }).where(eq(jobs.id, job.id));
  if (state === "resume") await fillSeries(b, { ...job, recurring: r });
  await postTeamNote(b.id, { jobId: job.id, leadId: job.leadId }, state === "pause" ? "⏸ Recurring service paused: upcoming visits taken off the schedule." : state === "resume" ? "▶ Recurring service resumed." : "⏹ Recurring service stopped.");
  revalidatePath(`/b/${slug}`, "layout");
}

/** Move one visit (this week only): the plan keeps its usual day for every other week. */
export async function moveVisit(slug: string, jobId: string, eventId: string, form: FormData) {
  const { b, job } = await loadJob(slug, jobId);
  const date = String(form.get("date") ?? "");
  const time = String(form.get("time") ?? "");
  if (!job.recurring || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return;
  const [ev] = await db.select().from(scheduleEvents).where(and(eq(scheduleEvents.id, eventId), eq(scheduleEvents.jobId, job.id), eq(scheduleEvents.recurring, true)));
  if (!ev) return;
  const tz = businessTz(b);
  const startsAt = atLocal(date, time, tz);
  if (startsAt <= new Date()) return;
  const from = localDay(ev.startsAt, tz);
  await db.update(scheduleEvents).set({ startsAt, endsAt: new Date(startsAt.getTime() + (ev.endsAt.getTime() - ev.startsAt.getTime())), title: ev.title.includes("(moved)") ? ev.title : `${ev.title} (moved)`, sequence: ev.sequence + 1 }).where(eq(scheduleEvents.id, ev.id));
  // Its usual day stays empty (the daily top-up won't put a second visit there); a plan change resets moves.
  const r = job.recurring;
  if (from !== date) await db.update(jobs).set({ recurring: { ...r, skipped: [...new Set([...(r.skipped ?? []), from])].sort().slice(-200), moved: [...new Set([...(r.moved ?? []), from])].slice(-200) } }).where(eq(jobs.id, job.id));
  await postTeamNote(b.id, { jobId: job.id, leadId: job.leadId }, `📅 One visit moved: ${from} → ${date} at ${time} (this week only).`);
  revalidatePath(`/b/${slug}`, "layout");
}
