"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { requireBusiness } from "@/lib/session";
import { approveQuote, sendQuote } from "@/app/quote-actions";
import { approveChecklist } from "@/app/checklist-actions";
import { sendScheduleToCustomer } from "@/app/schedule-actions";
import { connectedNetworks, publishPost } from "@/lib/social-posts";
import { appBase } from "@/lib/twilio";

/*
 * One-tap actions for the short pages alerts link to (/b/<slug>/go/...): each runs the same checks as
 * the full page, in one press.
 */

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Approve a drafted quote (if it isn't yet) and send it to the customer. */
export async function quickSendQuote(slug: string, quoteId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "view_financials");
  const [q] = await db.select().from(schema.quotes).where(and(eq(schema.quotes.id, quoteId), eq(schema.quotes.businessId, b.id)));
  if (!q) return { error: "Quote not found." };
  if (q.status === "draft") {
    try { await approveQuote(slug, quoteId, form); } catch (e) { return { error: msg(e) }; }
    const [now] = await db.select({ status: schema.quotes.status }).from(schema.quotes).where(eq(schema.quotes.id, quoteId));
    if (now?.status !== "approved") return { error: "It couldn't be approved: add the scope of work (What's included) on the full quote." };
  }
  const r = await sendQuote(slug, quoteId, null, form);
  return r && "ok" in r && r.ok ? { ok: `Approved and sent. ${r.ok}` } : r;
}

/** Approve the job's plan (if it isn't yet) and send the schedule to the customer to confirm. */
export async function quickApproveJob(slug: string, jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug);
  const [job] = await db.select().from(schema.jobs).where(and(eq(schema.jobs.id, jobId), eq(schema.jobs.businessId, b.id)));
  if (!job) return { error: "Job not found." };
  if (!job.checklistApprovedAt) {
    try { await approveChecklist(jobId, form); } catch (e) { return { error: msg(e) }; }
  }
  const r = await sendScheduleToCustomer(slug, jobId, null, form);
  return r && "ok" in r && r.ok ? { ok: `Plan approved. ${r.ok}` } : r;
}

/** Approve an autopilot post and publish it now. */
export async function quickPublishPost(slug: string, postId: string, _: FormState): Promise<FormState> {
  const { business: b, user } = await requireBusiness(slug, "manage_social");
  const [post] = await db.select().from(schema.socialPosts).where(and(eq(schema.socialPosts.id, postId), eq(schema.socialPosts.businessId, b.id)));
  if (!post) return { error: "Post not found." };
  if (post.status === "published") return { ok: "Already published." };
  const nets = connectedNetworks(b);
  const networks = post.networks.filter((n) => n !== "google" && (n !== "facebook" || nets.facebook) && (n !== "instagram" || (nets.instagram && post.photos.length)));
  if (!post.caption && !post.photos.length) return { error: "The post is empty: open it to add a caption or photo." };
  await db.update(schema.socialPosts).set({ status: "approved", approvedById: user.id, approvedAt: new Date() }).where(eq(schema.socialPosts.id, post.id));
  revalidatePath(`/b/${slug}/social/posts`);
  if (!networks.length) return { ok: "Approved. Nothing is connected to publish to automatically: open the post to copy it." };
  const r = await publishPost({ ...post, networks, status: "approved", scheduledAt: null }, b, appBase(await headers()), { now: true });
  const errs = Object.entries(r.results).filter(([, v]) => v?.error).map(([k, v]) => `${k}: ${v!.error}`);
  return errs.length ? { error: `Some of it didn't go out. ${errs.join(" ")}` } : { ok: "Approved and published." };
}
