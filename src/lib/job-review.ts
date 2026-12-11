import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, ChecklistItem, Job, User } from "@/db/schema";
import { managersOf } from "./field";
import { postTeamNote } from "./team-chat";
import { reviewSettings, sendReviewRequest } from "./reviews";
import { sendCompleted, workflowSettings } from "./workflow";

/*
 * The final check: once every checklist item is done, the job's managers check the work. They
 * send items back to the crew (with what to fix) or approve the work and complete the job.
 */

/** Who can approve the work and complete the job: its managers, and owners and managers in the office. */
export const canApprove = (user: Pick<User, "id" | "role">, job: Pick<Job, "managerId" | "managerIds">) =>
  managersOf(job).includes(user.id) || user.role === "owner" || user.role === "manager";

export function reviewState(job: Pick<Job, "status">, list: Pick<ChecklistItem, "doneAt">[]) {
  const total = list.length;
  const done = list.filter((i) => i.doneAt).length;
  if (job.status === "completed") return { stage: "completed" as const, done, total };
  return { stage: total > 0 && done === total ? ("ready" as const) : ("working" as const), done, total };
}

/** After an item is ticked: if that finished the checklist, tell the managers in the team chat (once). */
export async function noteIfReady(b: Business, job: Job, leadId: string | null) {
  if (job.status === "completed") return;
  const list = await db.select({ doneAt: schema.jobChecklistItems.doneAt }).from(schema.jobChecklistItems).where(eq(schema.jobChecklistItems.jobId, job.id));
  if (reviewState(job, list).stage !== "ready") return;
  const ids = managersOf(job);
  const names = ids.length ? (await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users)).filter((u) => ids.includes(u.id)).map((u) => u.name) : [];
  const who = names.length ? names.join(" or ") : "a manager";
  await postTeamNote(b.id, { jobId: job.id, leadId }, `📋 All ${list.length} checklist items are done. Ready for ${who} to check the work and complete the job.`);
}

/** The job is finished: the customer workflow's "completed" message (with the review link), or the plain review request. */
export async function afterCompleted(b: Business, jobId: string, userId: string | null) {
  const done = workflowSettings(b).steps.completed.enabled ? await sendCompleted(b, jobId, { userId }).catch((e) => (console.error("completed message:", e), null)) : null;
  if (!done && reviewSettings(b).enabled) {
    const r = await sendReviewRequest(b, jobId);
    if ("error" in r && r.error && !r.error.startsWith("A review request was already")) console.error("review request:", r.error);
  }
}
