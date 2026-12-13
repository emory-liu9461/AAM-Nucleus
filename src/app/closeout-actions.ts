"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { requireBusiness } from "@/lib/session";
import { agreeCloseoutBalance, closeOutJob } from "@/lib/closeout";
import { appBase } from "@/lib/twilio";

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
