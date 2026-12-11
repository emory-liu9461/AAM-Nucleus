"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { canPlan, fieldWork } from "@/lib/field";
import { businessTz } from "@/lib/calendar";
import { syncActualCost } from "@/lib/job-costing";
import { postTeamNote } from "@/lib/team-chat";
import { moneyExact as fmtMoney } from "@/lib/format";

/*
 * Receipts and other costs on a job. Anyone who can open the job (crew on it included) adds them,
 * usually as a photo of the receipt at a material pickup; the person who added one, the office or
 * the job's manager can remove it.
 */

const { jobCosts, jobPhotos } = schema;

async function access(jobId: string) {
  const w = await fieldWork(jobId);
  if (!w.job || w.job.id !== jobId) throw new Error("Not found.");
  return w;
}

async function after(w: Awaited<ReturnType<typeof access>>) {
  await syncActualCost(w.job!, businessTz(w.business));
  revalidatePath(`/field/${w.job!.id}`);
  revalidatePath(`/b/${w.business.slug}`, "layout");
}

export async function addJobCost(jobId: string, input: { kind: string; vendor: string; amount: string; spentOn: string; note: string; photoIds: string[] }): Promise<FormState> {
  const w = await access(jobId);
  if (w.viewer) return { error: "You're previewing as another role. Sign in as them to add receipts." };
  const amount = Math.round(Number(String(input.amount ?? "").replace(/[$,\s]/g, "")) * 100);
  if (!(amount > 0 && amount <= 100_000_000)) return { error: "Enter the receipt total, e.g. 123.45." };
  const kind = input.kind === "other" ? "other" : "material";
  const spentOn = /^\d{4}-\d{2}-\d{2}$/.test(input.spentOn ?? "") ? input.spentOn : null;
  const vendor = String(input.vendor ?? "").trim().slice(0, 100) || null;
  const note = String(input.note ?? "").trim().slice(0, 500) || null;
  const asked = [...new Set((input.photoIds ?? []).map(String).filter((v) => /^[0-9a-f-]{36}$/.test(v)))].slice(0, 6);
  const photoIds = asked.length
    ? (await db.update(jobPhotos).set({ kind: "receipt" }).where(and(eq(jobPhotos.jobId, jobId), inArray(jobPhotos.id, asked), isNull(jobPhotos.updateId))).returning({ id: jobPhotos.id })).map((p) => p.id)
    : [];
  await db.insert(jobCosts).values({ businessId: w.business.id, jobId, kind, vendor, amount, spentOn, note, photoIds, createdById: w.user.id });
  await postTeamNote(w.business.id, { jobId, leadId: w.lead?.id ?? null }, `🧾 ${w.user.name} added a ${kind === "material" ? "materials receipt" : "cost"}${vendor ? ` from ${vendor}` : ""}: ${fmtMoney(amount)}${note ? ` (${note})` : ""}.`);
  await after(w);
  revalidatePath("/chat");
  return { ok: `Added ${fmtMoney(amount)}${photoIds.length ? ` with ${photoIds.length} photo${photoIds.length === 1 ? "" : "s"}` : ""}.` };
}

export async function removeJobCost(jobId: string, costId: string) {
  const w = await access(jobId);
  const [c] = await db.select().from(jobCosts).where(and(eq(jobCosts.id, costId), eq(jobCosts.jobId, jobId)));
  if (!c) return;
  if (c.createdById !== w.user.id && !canPlan(w.user, w.job!)) throw new Error("Only the person who added it, the office or the job's manager can remove it.");
  await db.delete(jobCosts).where(eq(jobCosts.id, c.id));
  if (c.photoIds.length) await db.delete(jobPhotos).where(and(eq(jobPhotos.jobId, jobId), inArray(jobPhotos.id, c.photoIds)));
  await after(w);
}
