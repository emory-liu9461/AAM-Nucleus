"use server";

import { revalidatePath } from "next/cache";
import { channelsText } from "@/lib/format";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { requirePlanner } from "@/lib/field";
import { planSummary, prefsFrom } from "@/lib/schedule-confirm";
import { jobPrepGuide, scheduleConfirmText, sendScheduleConfirm } from "@/lib/workflow";
import { setJobWindow } from "@/app/staff-actions";
import { notify } from "@/lib/alerts";
import { postTeamNote } from "@/lib/team-chat";
import { jobWindow } from "@/lib/checklist";
import { businessTz, localDay } from "@/lib/calendar";

const { jobs, businesses, jobChecklistItems } = schema;

const refresh = (slug: string, jobId: string) => {
  revalidatePath(`/b/${slug}`, "layout");
  revalidatePath(`/b/${slug}/jobs/${jobId}`);
};

/** The office types in what the customer asked for (by phone, or a job won without the online quote). */
export async function saveJobPrefs(slug: string, jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const { job } = await requirePlanner(slug, jobId);
  const p = prefsFrom(form);
  if ("error" in p) return { error: p.error };
  await db.update(jobs).set(p).where(eq(jobs.id, job.id));
  refresh(slug, jobId);
  return { ok: "Saved." };
}

/** Start the plan on the customer's date: the whole plan moves, keeping its length. */
export async function startOnPreferred(slug: string, jobId: string, state: FormState): Promise<FormState> {
  const { business: b, job } = await requirePlanner(slug, jobId);
  if (!job.preferredStart) return { error: "The customer didn't give a start date." };
  const list = await db.select().from(jobChecklistItems).where(eq(jobChecklistItems.jobId, jobId));
  const w = jobWindow(job, list, localDay(new Date(), businessTz(b)));
  const len = Math.max(0, Math.round((Date.parse(w.to) - Date.parse(w.from)) / 864e5));
  const end = new Date(Date.parse(job.preferredStart) + len * 864e5).toISOString().slice(0, 10);
  const form = new FormData();
  form.set("startDate", job.preferredStart);
  form.set("endDate", end);
  form.set("workHours", job.workHours ?? "");
  const r = await setJobWindow(slug, jobId, state, form);
  return r && "error" in r && r.error ? r : { ok: `The plan now starts on the customer's date and runs to ${end}.` };
}

/** Send the planned schedule to the customer to confirm. Needs the approved task list. */
export async function sendScheduleToCustomer(slug: string, jobId: string, _: FormState, form?: FormData): Promise<FormState> {
  const { business: b, user, job } = await requirePlanner(slug, jobId);
  if (!job.checklistApprovedAt) return { error: "Approve the task list first: the schedule comes from it." };
  const plan = planSummary(await db.select().from(jobChecklistItems).where(eq(jobChecklistItems.jobId, jobId)));
  if (!plan) return { error: "The task list has no dates yet." };
  const picked = form?.get("channel");
  const channel = picked === "sms" || picked === "email" ? picked : undefined;
  // What the homeowner is told: the message as edited, and this job's "before we arrive" list.
  let text = String(form?.get("message") ?? "").trim().slice(0, 1500);
  if (form?.has("prepGuide")) {
    const rules = String(form.get("prepGuide") ?? "").split("\n").map((l) => l.replace(/^[-•*\s]+/, "").trim()).filter(Boolean).slice(0, 30);
    const [lead] = job.leadId ? await db.select({ title: schema.leads.title, scope: schema.leads.scope, notes: schema.leads.notes }).from(schema.leads).where(eq(schema.leads.id, job.leadId)) : [];
    const auto = jobPrepGuide(b, { ...job, prepGuide: null }, lead).rules;
    const same = rules.length === auto.length && rules.every((r, i) => r === auto[i]);
    await db.update(jobs).set({ prepGuide: rules.length && !same ? rules : null }).where(eq(jobs.id, job.id));
    if (rules.length && form.get("includePrep") === "on") text = `${text || (await scheduleConfirmText(b, jobId, plan))}\n\nBefore we arrive:\n${rules.map((r) => `- ${r}`).join("\n")}`;
  }
  const r = await sendScheduleConfirm(b, jobId, plan, { userId: user.id, channel, text: text || undefined });
  await db.update(jobs).set({ scheduleSentAt: new Date(), scheduleConfirmedAt: null, scheduleReply: null, scheduleReplyAt: null }).where(eq(jobs.id, job.id));
  await postTeamNote(b.id, { jobId, leadId: job.leadId }, `📨 ${user.name} sent the schedule to the customer to confirm${r.channels.length ? ` (by ${channelsText(r.channels)})` : ""}: ${plan.text}.`);
  refresh(slug, jobId);
  if (r.error) return { error: `Shown on the customer's project page, but the ${channel === "email" ? "email" : channel === "sms" ? "text" : "message"} didn't go out (${r.error}).${channel ? ` Try the other way, or send them the link yourself.` : " Send them the link yourself."}` };
  return { ok: r.channels.length ? `Sent by ${channelsText(r.channels)}. The customer confirms on their project page.` : "Put on the customer's project page." };
}

/** The office marks it confirmed (the customer said yes by phone). */
export async function markScheduleConfirmed(slug: string, jobId: string) {
  const { user, job, business: b } = await requirePlanner(slug, jobId);
  if (!job.checklistApprovedAt) return;
  await db.update(jobs).set({ scheduleConfirmedAt: new Date(), scheduleSentAt: job.scheduleSentAt ?? new Date() }).where(eq(jobs.id, job.id));
  await postTeamNote(b.id, { jobId, leadId: job.leadId }, `✓ ${user.name} marked the schedule confirmed with the customer.`);
  refresh(slug, jobId);
}

/* ---------- the customer's project page (/p/<token>) ---------- */

async function byToken(token: string) {
  if (!/^[a-f0-9]{32}$/.test(token)) return null;
  const [row] = await db.select({ job: jobs, b: businesses }).from(jobs).innerJoin(businesses, eq(businesses.id, jobs.businessId)).where(eq(jobs.portalToken, token));
  return row && row.job.scheduleSentAt && !row.job.scheduleConfirmedAt && row.job.status === "scheduled" ? row : null;
}

export async function customerConfirmSchedule(token: string) {
  const row = await byToken(token);
  if (row) {
    await db.update(jobs).set({ scheduleConfirmedAt: new Date(), scheduleReply: null }).where(and(eq(jobs.id, row.job.id)));
    await postTeamNote(row.b.id, { jobId: row.job.id, leadId: row.job.leadId }, "✓ The customer confirmed the schedule. The job is scheduled.");
    await notify(row.b, "booking", { title: `Schedule confirmed: ${row.job.name}`, detail: "The customer confirmed the planned dates and hours.", path: `/b/${row.b.slug}/jobs/${row.job.id}` });
    revalidatePath(`/b/${row.b.slug}`, "layout");
  }
  redirect(`/p/${token}#schedule-confirm`);
}

export async function customerAskScheduleChange(token: string, form: FormData) {
  const row = await byToken(token);
  const reply = String(form.get("reply") ?? "").trim().slice(0, 1000);
  if (row && reply) {
    await db.update(jobs).set({ scheduleReply: reply, scheduleReplyAt: new Date() }).where(eq(jobs.id, row.job.id));
    await postTeamNote(row.b.id, { jobId: row.job.id, leadId: row.job.leadId }, `✏️ The customer asked for a change to the schedule: "${reply}"`);
    await notify(row.b, "needsReply", { title: `Schedule change asked: ${row.job.name}`, detail: reply, path: `/b/${row.b.slug}/jobs/${row.job.id}#customer-schedule` });
    revalidatePath(`/b/${row.b.slug}`, "layout");
  }
  redirect(`/p/${token}#schedule-confirm`);
}
