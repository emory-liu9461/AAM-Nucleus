"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { requireBusiness } from "@/lib/session";
import { agreeCloseoutBalance, closeOutJob } from "@/lib/closeout";
import { appBase } from "@/lib/twilio";
import { removeJob } from "@/lib/job-remove";
import { redirect } from "next/navigation";

// Closing out a cancelled job moves money (voids bills, bills an agreed balance), so it's for people who see financials.
async function load(slug: string, jobId: string) {
  const { business: b, user } = await requireBusiness(slug, "view_financials");
  const [job] = await db.select().from(schema.jobs).where(and(eq(schema.jobs.id, jobId), eq(schema.jobs.businessId, b.id)));
  if (!job) throw new Error("Job not found.");
  return { b, user, job, base: appBase(await headers()) };
}

export async function closeOut(slug: string, jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const { b, user, job, base } = await load(slug, jobId);
  if (job.status !== "scheduled" && job.status !== "in_progress") return { error: "Only a job that's booked or under way can be closed out." };
  const r = await closeOutJob(b, job, user, form, base);
  revalidatePath(`/b/${slug}`, "layout");
  return r;
}

export async function agreeBalance(slug: string, jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const { b, user, job, base } = await load(slug, jobId);
  const r = await agreeCloseoutBalance(b, job, user, form, base);
  revalidatePath(`/b/${slug}`, "layout");
  return r;
}

/** Owners only: delete a job outright (test jobs, duplicates). Refused once payments are recorded. */
export async function deleteJob(slug: string, jobId: string, from: "list" | "page", _: FormState, form: FormData): Promise<FormState> {
  const { b, user, job } = await load(slug, jobId);
  if (user.role !== "owner") return { error: "Only an owner can delete a job." };
  const r = await removeJob(b, job, { deleteRequest: form.get("deleteRequest") === "on" });
  if (r.error) return { error: r.error };
  revalidatePath(`/b/${slug}`, "layout");
  if (from === "page") redirect(`/b/${slug}/jobs?deleted=${encodeURIComponent(job.number ?? job.name)}`);
  return { ok: `Deleted ${job.number ?? job.name}.` };
}
