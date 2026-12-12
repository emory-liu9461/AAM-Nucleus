"use server";

import { revalidatePath } from "next/cache";
import { and, eq, max } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { canPlan, fieldWork } from "@/lib/field";
import { getSession } from "@/lib/session";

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

/** Add a line: what, how many, unit, a note (colour, store…). */
export async function addMaterial(jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const w = await access(jobId, true);
  const name = clean(form, "name", 200);
  if (!name) return { error: "What's the material?" };
  const [{ top }] = await db.select({ top: max(jobMaterials.position) }).from(jobMaterials).where(eq(jobMaterials.jobId, jobId));
  await db.insert(jobMaterials).values({ jobId, name, qty: clean(form, "qty", 20), unit: clean(form, "unit", 30), note: clean(form, "note", 300), position: (top ?? 0) + 10 });
  await db.update(schema.jobs).set({ materialsListed: true }).where(eq(schema.jobs.id, jobId));
  refresh(w);
  return { ok: `Added ${name}.` };
}

/** Change a line. */
export async function updateMaterial(jobId: string, id: string, _: FormState, form: FormData): Promise<FormState> {
  const w = await access(jobId, true);
  const name = clean(form, "name", 200);
  if (!name) return { error: "What's the material?" };
  await db.update(jobMaterials).set({ name, qty: clean(form, "qty", 20), unit: clean(form, "unit", 30), note: clean(form, "note", 300) }).where(and(eq(jobMaterials.id, id), eq(jobMaterials.jobId, jobId)));
  refresh(w);
  return { ok: "Saved." };
}

export async function removeMaterial(jobId: string, id: string) {
  const w = await access(jobId, true);
  await db.delete(jobMaterials).where(and(eq(jobMaterials.id, id), eq(jobMaterials.jobId, jobId)));
  refresh(w);
}
