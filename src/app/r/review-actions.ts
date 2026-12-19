"use server";

import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { notify } from "@/lib/alerts";
import { postTeamNote } from "@/lib/team-chat";

export type ReviewState = { ok?: boolean; error?: string } | null;

/** The customer's stars and comment on our own review page (the link in their message is the key). */
export async function submitReview(token: string, _: ReviewState, form: FormData): Promise<ReviewState> {
  if (!/^[\w-]{6,40}$/.test(token)) return { error: "This review link has expired." };
  const rating = Number(form.get("rating"));
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return { error: "Pick 1 to 5 stars." };
  const comment = String(form.get("comment") ?? "").trim().slice(0, 2000) || null;
  const [row] = await db
    .select({ req: schema.reviewRequests, b: schema.businesses, first: schema.contacts.firstName, last: schema.contacts.lastName, job: schema.jobs.name, leadId: schema.jobs.leadId })
    .from(schema.reviewRequests)
    .innerJoin(schema.businesses, eq(schema.businesses.id, schema.reviewRequests.businessId))
    .innerJoin(schema.contacts, eq(schema.contacts.id, schema.reviewRequests.contactId))
    .leftJoin(schema.jobs, eq(schema.jobs.id, schema.reviewRequests.jobId))
    .where(eq(schema.reviewRequests.token, token));
  if (!row) return { error: "This review link has expired." };
  if (row.req.ratedAt) return { ok: true }; // already left one
  await db.update(schema.reviewRequests).set({ rating, comment, shareOk: form.get("share") === "on", ratedAt: new Date(), clickedAt: row.req.clickedAt ?? new Date() }).where(eq(schema.reviewRequests.id, row.req.id));
  const who = `${row.first} ${row.last}`.trim() || "A customer";
  const line = `⭐ ${who} left a ${rating}-star review${row.job ? ` for ${row.job}` : ""}${comment ? `: “${comment}”` : "."}`;
  if (row.req.jobId) await postTeamNote(row.b.id, { jobId: row.req.jobId, leadId: row.leadId ?? null }, line).catch(() => {});
  await notify(row.b, "newLead", { title: `${rating}-star review from ${who}`, detail: comment ?? "", path: row.req.jobId ? `/b/${row.b.slug}/jobs/${row.req.jobId}` : `/b/${row.b.slug}/contacts/${row.req.contactId}` }).catch(() => {});
  return { ok: true };
}
