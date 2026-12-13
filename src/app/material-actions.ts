"use server";

import { revalidatePath } from "next/cache";
import { and, eq, max } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { canPlan, fieldWork } from "@/lib/field";
import { can, getSession } from "@/lib/session";
import { materialsPlan, syncMaterialsCost } from "@/lib/materials";
import { moneyExact } from "@/lib/format";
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
// "$ each" in dollars → cents; blank = no price. Only people who see financials send (or change) it.
const money = (form: FormData): number | null | undefined => {
  if (!form.has("unitCost")) return undefined;
  const raw = String(form.get("unitCost") ?? "").replace(/[$,\s]/g, "");
  if (!raw) return null;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 && v < 1e6 ? Math.round(v * 100) : null;
};
const seesMoney = (w: Awaited<ReturnType<typeof access>>) => can(w.user, "view_financials");
const costNote = (delta: number) => (delta ? ` The job's planned cost ${delta > 0 ? "went up" : "went down"} ${moneyExact(Math.abs(delta))}.` : "");

/** Add a line: what, how many, unit, a note (colour, store…). From the crew, it's a request to approve. */
export async function addMaterial(jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const w = await access(jobId);
  const name = clean(form, "name", 200);
  if (!name) return { error: "What's the material?" };
  if ((await getSession())?.viewer) return { error: "You're viewing as someone else." };
  if (!canPlan(w.user, w.job!)) {
    const [{ top: t }] = await db.select({ top: max(jobMaterials.position) }).from(jobMaterials).where(eq(jobMaterials.jobId, jobId));
    const qty = clean(form, "qty", 20), unit = clean(form, "unit", 30), note = clean(form, "note", 300);
    await db.insert(jobMaterials).values({ jobId, name, qty, unit, note, unitCost: null, position: (t ?? 0) + 10, pending: true, requestedById: w.user.id });
    const what = `${qty ? `${qty}${unit ? ` ${unit}` : ""} ` : ""}${name}`;
    await postTeamNote(w.business.id, { jobId, leadId: w.job!.leadId ?? null }, `🛒 ${w.user.name} asked to add ${what} to the materials list${note ? ` (${note})` : ""}. The office or the job's manager approves it on the job.`);
    refresh(w);
    revalidatePath("/chat");
    return { ok: `Asked for ${name}. It goes on the list once the office or the job's manager approves it.` };
  }
  const [{ top }] = await db.select({ top: max(jobMaterials.position) }).from(jobMaterials).where(eq(jobMaterials.jobId, jobId));
  const before = (await materialsPlan(jobId)).cost;
  const unitCost = seesMoney(w) ? money(form) ?? null : null;
  await db.insert(jobMaterials).values({ jobId, name, qty: clean(form, "qty", 20), unit: clean(form, "unit", 30), note: clean(form, "note", 300), unitCost, position: (top ?? 0) + 10 });
  await db.update(schema.jobs).set({ materialsListed: true }).where(eq(schema.jobs.id, jobId));
  const delta = await syncMaterialsCost(jobId, before);
  refresh(w);
  return { ok: `Added ${name}.${seesMoney(w) ? costNote(delta) : ""}` };
}

/** Change a line. */
export async function updateMaterial(jobId: string, id: string, _: FormState, form: FormData): Promise<FormState> {
  const w = await access(jobId, true);
  const name = clean(form, "name", 200);
  if (!name) return { error: "What's the material?" };
  const before = (await materialsPlan(jobId)).cost;
  const unitCost = seesMoney(w) ? money(form) : undefined; // crew edits leave the price alone
  await db.update(jobMaterials).set({ name, qty: clean(form, "qty", 20), unit: clean(form, "unit", 30), note: clean(form, "note", 300), ...(unitCost !== undefined ? { unitCost } : {}) }).where(and(eq(jobMaterials.id, id), eq(jobMaterials.jobId, jobId)));
  const delta = await syncMaterialsCost(jobId, before);
  refresh(w);
  return { ok: `Saved.${seesMoney(w) ? costNote(delta) : ""}` };
}

export async function removeMaterial(jobId: string, id: string) {
  const w = await access(jobId, true);
  const before = (await materialsPlan(jobId)).cost;
  await db.delete(jobMaterials).where(and(eq(jobMaterials.id, id), eq(jobMaterials.jobId, jobId)));
  await syncMaterialsCost(jobId, before);
  refresh(w);
}

/** Approve a line the crew asked for (with its price, for people who see financials): it goes on the list and into the planned cost. */
export async function approveMaterial(jobId: string, id: string, _: FormState, form: FormData): Promise<FormState> {
  const w = await access(jobId, true);
  const [m] = await db.select().from(jobMaterials).where(and(eq(jobMaterials.id, id), eq(jobMaterials.jobId, jobId)));
  if (!m) return { error: "That request is gone." };
  if (!m.pending) return { ok: "Already approved." };
  const before = (await materialsPlan(jobId)).cost;
  const unitCost = seesMoney(w) ? money(form) : undefined;
  await db.update(jobMaterials).set({ pending: false, approvedById: w.user.id, approvedAt: new Date(), ...(unitCost !== undefined ? { unitCost } : {}) }).where(eq(jobMaterials.id, id));
  const delta = await syncMaterialsCost(jobId, before);
  await postTeamNote(w.business.id, { jobId, leadId: w.job!.leadId ?? null }, `✅ ${w.user.name} approved ${m.name} for the materials list.`);
  refresh(w);
  revalidatePath("/chat");
  return { ok: `Approved ${m.name}: it's on the list.${seesMoney(w) ? costNote(delta) : ""}` };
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
