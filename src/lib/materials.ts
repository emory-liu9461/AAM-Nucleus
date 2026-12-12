import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Job, JobMaterial } from "@/db/schema";
import { jobQuote } from "./checklist";

const { jobMaterials, jobs } = schema;

const qtyText = (n: unknown) => {
  const v = Number(n);
  return Number.isFinite(v) && v > 0 ? String(Math.round(v * 100) / 100) : null;
};

/**
 * The job's pick-up list: made from the quote's materials the first time it's needed (once: after
 * that it's whatever the office and crew keep on it).
 */
export async function materialsFor(job: Pick<Job, "id" | "leadId" | "materialsListed">): Promise<JobMaterial[]> {
  if (!job.materialsListed) {
    await db.transaction(async (tx) => {
      const [j] = await tx.select({ listed: jobs.materialsListed }).from(jobs).where(eq(jobs.id, job.id)).for("update");
      if (!j || j.listed) return;
      const q = await jobQuote(job);
      const lines = (q?.items.materials ?? []).filter((m) => m.name?.trim());
      if (lines.length)
        await tx.insert(jobMaterials).values(lines.slice(0, 100).map((m, i) => ({ jobId: job.id, name: m.name.trim().slice(0, 200), qty: qtyText(m.qty), unit: m.unit?.trim().slice(0, 30) || null, position: i * 10 })));
      await tx.update(jobs).set({ materialsListed: true }).where(eq(jobs.id, job.id));
    });
  }
  return db.select().from(jobMaterials).where(eq(jobMaterials.jobId, job.id)).orderBy(asc(jobMaterials.position), asc(jobMaterials.createdAt));
}

/** Picked up / total per job (for the Field cards and the pickup task). */
export async function materialsCount(jobId: string) {
  const rows = await db.select({ picked: jobMaterials.pickedAt }).from(jobMaterials).where(and(eq(jobMaterials.jobId, jobId)));
  return { picked: rows.filter((r) => r.picked).length, total: rows.length };
}
