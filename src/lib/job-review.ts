import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, ChecklistItem, Job, User } from "@/db/schema";
import { managersOf } from "./field";
import { postTeamNote } from "./team-chat";
import { reviewSettings, sendReviewRequest } from "./reviews";
import { sendCompleted, sendFinalInvoice, workflowSettings } from "./workflow";
import { channelsText, moneyExact } from "./format";
import { billRemainder } from "./invoice-new";
import { currentBill, jobBills } from "./job-paid";

/*
 * Two checks once every checklist item is done:
 *   1. The manager checks the work: sends items back to the crew (with what to fix), or marks the work checked.
 *   2. The owner confirms the job is done, which completes it (and sends the customer the completed message).
 * An owner who manages the job, or a job with no managers, takes both steps in one.
 */

type Who = Pick<User, "id" | "role">;
type Managed = Pick<Job, "managerId" | "managerIds">;

/** Step 1: the job's managers, and managers in the office. */
export const canCheck = (user: Who, job: Managed) => managersOf(job).includes(user.id) || user.role === "manager";
/** Step 2: owners. */
export const canConfirm = (user: Who) => user.role === "owner";
/** An owner who manages the job (or a job nobody manages) checks and confirms in one step. */
export const confirmsBoth = (user: Who, job: Managed) => canConfirm(user) && (managersOf(job).includes(user.id) || managersOf(job).length === 0);
/** Can check the work at all (send items back, reopen). */
export const canApprove = (user: Who, job: Managed) => canCheck(user, job) || canConfirm(user);

export type ReviewStage = "working" | "ready" | "checked" | "completed";

export function reviewState(job: Pick<Job, "status" | "reviewedAt">, list: Pick<ChecklistItem, "doneAt">[]) {
  const total = list.length;
  const done = list.filter((i) => i.doneAt).length;
  const stage: ReviewStage =
    job.status === "completed" || job.status === "closed" ? "completed" : job.reviewedAt ? "checked" : total > 0 && done === total ? "ready" : "working";
  return { stage, done, total };
}

/** What this person should do next on the job, if anything: "check" (step 1) or "confirm" (step 2). */
export function nextStepFor(user: Who, job: Managed, stage: ReviewStage) {
  if (stage === "ready" && confirmsBoth(user, job)) return "both" as const;
  if (stage === "ready" && canCheck(user, job)) return "check" as const;
  if (stage === "checked" && canConfirm(user)) return "confirm" as const;
  return null;
}

/** After an item is ticked: if that finished the checklist, tell the managers in the team chat (once). */
export async function noteIfReady(b: Business, job: Job, leadId: string | null) {
  if (job.status === "completed" || job.status === "closed") return;
  const list = await db.select({ doneAt: schema.jobChecklistItems.doneAt }).from(schema.jobChecklistItems).where(eq(schema.jobChecklistItems.jobId, job.id));
  if (reviewState(job, list).stage !== "ready") return;
  const ids = managersOf(job);
  const names = ids.length ? (await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users)).filter((u) => ids.includes(u.id)).map((u) => u.name) : [];
  const next = names.length ? `${names.join(" or ")} to check the work, then the owner confirms the job is done` : "the owner to check the work and confirm the job is done";
  await postTeamNote(b.id, { jobId: job.id, leadId }, `📋 All ${list.length} checklist items are done. Ready for ${next}.`);
}

/**
 * The job is finished: bill what's left of the contract (if the Final invoice message is on), then the
 * customer workflow's "completed" message, with the invoice's link to pay and the review link (or the plain
 * review request), and the bill's link on its own only if the completed message didn't go out.
 * Returns the bill that was sent and a one-line summary of it.
 */
export async function afterCompleted(b: Business, jobId: string, userId: string | null) {
  const wf = workflowSettings(b);
  const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
  // The final bill first, so the completed message's project page link already has it.
  const made = job && wf.steps.invoice.enabled ? await billRemainder(b, job, userId).catch((e) => (console.error("final invoice:", e), null)) : null;
  const bills = await jobBills(jobId);
  // The bill to send: the new final invoice, else the newest one still owing (none when it's all paid).
  const owing = currentBill(bills, made?.id);
  const bill = wf.steps.invoice.enabled && owing && owing.left > 0 ? owing : undefined;
  const done = wf.steps.completed.enabled ? await sendCompleted(b, jobId, { userId, bill }).catch((e) => (console.error("completed message:", e), null)) : null;
  if (!done && reviewSettings(b).enabled) {
    const r = await sendReviewRequest(b, jobId);
    if ("error" in r && r.error && !r.error.startsWith("A review request was already")) console.error("review request:", r.error);
  }
  // The invoice went with the completed message; on its own only when that message didn't go out.
  const sent = done?.channels.length ? done : await sendFinalInvoice(b, jobId, bill, { userId }).catch((e) => (console.error("final invoice:", e), null));
  if (!sent || !bill) return null;
  const summary = `${made ? "Final invoice" : "Invoice"} ${bill.inv.number} (${moneyExact(bill.left)}) ${sent.channels.length ? `sent to the customer by ${channelsText(sent.channels)}` : `made but not sent (${sent.error}): send the link from the job's invoices`}`;
  await postTeamNote(b.id, { jobId, leadId: job?.leadId ?? null }, `🧾 ${summary}.`);
  return { ...sent, summary };
}
