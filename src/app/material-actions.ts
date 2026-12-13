"use server";

import { revalidatePath } from "next/cache";
import { and, eq, max } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { canPlan, fieldWork } from "@/lib/field";
import { can, getSession } from "@/lib/session";
import { materialsPlan, syncMaterialsCost } from "@/lib/materials";
import { moneyExact } from "@/lib/format";

/*
 * The job's materials pick-up list: anyone on the job ticks lines off as they're picked up; the office
 * or the job's manager adds, changes and removes lines.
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
  if (!m) return;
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

/** Add a line: what, how many, unit, a note (colour, store…). */
export async function addMaterial(jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const w = await access(jobId, true);
  const name = clean(form, "name", 200);
  if (!name) return { error: "What's the material?" };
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
