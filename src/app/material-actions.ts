"use server";

import { revalidatePath } from "next/cache";
import { and, eq, max } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { canPlan, fieldWork } from "@/lib/field";
import { can, getSession } from "@/lib/session";
import { shiftPlannedCost } from "@/lib/materials";
import { lineCostOf } from "@/lib/material-cost";
import { dollarsToCents, moneyExact } from "@/lib/format";
import { postTeamNote } from "@/lib/team-chat";

/*
 * The job's materials pick-up list: anyone on the job ticks lines off as they're picked up; the office
 * or the job's manager adds, changes and removes lines. The crew can ask for something that isn't on
 * the list: it waits for the office or the job's manager to approve it (or turn it down).
 */

const { jobMaterials } = schema;

async function access(jobId: string, edit = false) {
  const w = await fieldWork(jobId);
  if (!w.job || w.job.id !== jobId) throw new Error("Not found.");
  if (edit && !canPlan(w.user, w.job)) throw new Error("Only the office or this job's manager can change the materials list.");
  return w;
}
const refresh = (w: Awaited<ReturnType<typeof access>>) => {
  revalidatePath(`/field/${w.job!.id}`);
  revalidatePath(`/field`);
  revalidatePath(`/b/${w.business.slug}`, "layout");
};

/** Picked up (or not after all). */
export async function togglePicked(jobId: string, id: string) {
  const w = await access(jobId);
  const [m] = await db.select().from(jobMaterials).where(and(eq(jobMaterials.id, id), eq(jobMaterials.jobId, jobId)));
  if (!m || m.pending) return; // asked for, not approved yet
  const viewer = (await getSession())?.viewer;
  await db.update(jobMaterials).set(m.pickedAt ? { pickedAt: null, pickedById: null } : { pickedAt: new Date(), pickedById: viewer ? null : w.user.id }).where(eq(jobMaterials.id, id));
  refresh(w);
}

const clean = (form: FormData, k: string, n: number) => String(form.get(k) ?? "").trim().slice(0, n) || null;
const fields = (form: FormData) => ({ qty: clean(form, "qty", 20), unit: clean(form, "unit", 30), note: clean(form, "note", 300) });
// "$ each" in dollars → cents; blank = no price. Only people who see financials send (or change) it.
const unitCostOf = (form: FormData): number | null | undefined => {
  if (!form.has("unitCost")) return undefined;
  const raw = String(form.get("unitCost") ?? "").replace(/[$,\s]/g, "");
  if (!raw || !Number.isFinite(Number(raw))) return null;
  const v = dollarsToCents(raw);
  return v >= 0 && v < 1e8 ? v : null;
};
const costNote = (delta: number) => (delta ? ` The job's planned cost ${delta > 0 ? "went up" : "went down"} ${moneyExact(Math.abs(delta))}.` : "");
const nextPosition = async (jobId: string) => ((await db.select({ top: max(jobMaterials.position) }).from(jobMaterials).where(eq(jobMaterials.jobId, jobId)))[0].top ?? 0) + 10;

/** Add a line: what, how many, unit, a note (colour, store…). From the crew, it's a request to approve. */
export async function addMaterial(jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const w = await access(jobId);
  const name = clean(form, "name", 200);
  if (!name) return { error: "What's the material?" };
  if ((await getSession())?.viewer) return { error: "You're viewing as someone else." };
  const f = fields(form);
  const position = await nextPosition(jobId);
  if (!canPlan(w.user, w.job!)) {
    await db.insert(jobMaterials).values({ jobId, name, ...f, position, pending: true, requestedById: w.user.id });
    const what = `${f.qty ? `${f.qty}${f.unit ? ` ${f.unit}` : ""} ` : ""}${name}`;
    await postTeamNote(w.business.id, { jobId, leadId: w.job!.leadId ?? null }, `🛒 ${w.user.name} asked to add ${what} to the materials list${f.note ? ` (${f.note})` : ""}. The office or the job's manager approves it on the job.`);
    refresh(w);
    revalidatePath("/chat");
    return { ok: `Asked for ${name}. It goes on the list once the office or the job's manager approves it.` };
  }
  const sees = can(w.user, "view_financials");
  const unitCost = sees ? unitCostOf(form) ?? null : null;
  await db.insert(jobMaterials).values({ jobId, name, ...f, unitCost, position });
  await db.update(schema.jobs).set({ materialsListed: true }).where(eq(schema.jobs.id, jobId));
  const delta = await shiftPlannedCost(jobId, lineCostOf({ qty: f.qty, unitCost }));
  refresh(w);
  return { ok: `Added ${name}.${sees ? costNote(delta) : ""}` };
}

/** Change a line. */
export async function updateMaterial(jobId: string, id: string, _: FormState, form: FormData): Promise<FormState> {
  const w = await access(jobId, true);
  const name = clean(form, "name", 200);
  if (!name) return { error: "What's the material?" };
  const [old] = await db.select().from(jobMaterials).where(and(eq(jobMaterials.id, id), eq(jobMaterials.jobId, jobId)));
  if (!old) return { error: "That line is gone." };
  const sees = can(w.user, "view_financials");
  const f = fields(form);
  const unitCost = sees ? unitCostOf(form) : undefined; // crew edits leave the price alone
  await db.update(jobMaterials).set({ name, ...f, ...(unitCost !== undefined ? { unitCost } : {}) }).where(eq(jobMaterials.id, id));
  // A request waiting for approval isn't in the planned cost yet.
  const delta = old.pending ? 0 : await shiftPlannedCost(jobId, lineCostOf({ qty: f.qty, unitCost: unitCost === undefined ? old.unitCost : unitCost }) - lineCostOf(old));
  refresh(w);
  return { ok: `Saved.${sees ? costNote(delta) : ""}` };
}

export async function removeMaterial(jobId: string, id: string) {
  const w = await access(jobId, true);
  const [gone] = await db.delete(jobMaterials).where(and(eq(jobMaterials.id, id), eq(jobMaterials.jobId, jobId))).returning();
  if (gone && !gone.pending) await shiftPlannedCost(jobId, -lineCostOf(gone));
  refresh(w);
}

/** Approve a line the crew asked for (with its price, for people who see financials): it goes on the list and into the planned cost. */
export async function approveMaterial(jobId: string, id: string, _: FormState, form: FormData): Promise<FormState> {
  const w = await access(jobId, true);
  const [m] = await db.select().from(jobMaterials).where(and(eq(jobMaterials.id, id), eq(jobMaterials.jobId, jobId)));
  if (!m) return { error: "That request is gone." };
  if (!m.pending) return { ok: "Already approved." };
  const sees = can(w.user, "view_financials");
  const unitCost = sees ? unitCostOf(form) : undefined;
  await db.update(jobMaterials).set({ pending: false, approvedById: w.user.id, approvedAt: new Date(), ...(unitCost !== undefined ? { unitCost } : {}) }).where(eq(jobMaterials.id, id));
  const delta = await shiftPlannedCost(jobId, lineCostOf({ qty: m.qty, unitCost: unitCost === undefined ? m.unitCost : unitCost }));
  await postTeamNote(w.business.id, { jobId, leadId: w.job!.leadId ?? null }, `✅ ${w.user.name} approved ${m.name} for the materials list.`);
  refresh(w);
  revalidatePath("/chat");
  return { ok: `Approved ${m.name}: it's on the list.${sees ? costNote(delta) : ""}` };
}

/** Turn down a request (or the person who asked takes it back). */
export async function declineMaterial(jobId: string, id: string) {
  const w = await access(jobId);
  const [m] = await db.select().from(jobMaterials).where(and(eq(jobMaterials.id, id), eq(jobMaterials.jobId, jobId)));
  if (!m?.pending) return;
  const mine = m.requestedById === w.user.id && !(await getSession())?.viewer;
  if (!mine && !canPlan(w.user, w.job!)) throw new Error("Only the office or this job's manager can turn down a request.");
  await db.delete(jobMaterials).where(eq(jobMaterials.id, id));
  if (!mine) await postTeamNote(w.business.id, { jobId, leadId: w.job!.leadId ?? null }, `${w.user.name} turned down ${m.name} for the materials list.`);
  refresh(w);
  revalidatePath("/chat");
}
