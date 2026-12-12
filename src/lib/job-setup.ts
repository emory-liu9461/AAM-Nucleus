import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Job } from "@/db/schema";
import { managersOf } from "@/lib/field";

/*
 * The manager's workflow once the customer accepts the quote: the job exists, then the manager
 * sets the schedule (dates, hours, crew booked), builds the task list and approves it, and the
 * job is ready to start.
 */

export type SetupStep = { key: "accepted" | "manager" | "schedule" | "tasks" | "approve" | "start"; title: string; hint: string; href: string; done: boolean };

type JobLike = Pick<Job, "id" | "status" | "startDate" | "endDate" | "managerId" | "managerIds" | "checklistApprovedAt">;

/** Per job: is any crew booked, how many tasks it has. */
async function facts(jobIds: string[]) {
  if (!jobIds.length) return new Map<string, { crew: number; tasks: number }>();
  const [crew, tasks] = await Promise.all([
    db.select({ jobId: schema.scheduleEvents.jobId, n: sql<number>`count(distinct ${schema.eventStaff.staffId})::int` })
      .from(schema.eventStaff).innerJoin(schema.scheduleEvents, eq(schema.scheduleEvents.id, schema.eventStaff.eventId))
      .where(inArray(schema.scheduleEvents.jobId, jobIds)).groupBy(schema.scheduleEvents.jobId),
    db.select({ jobId: schema.jobChecklistItems.jobId, n: sql<number>`count(*)::int` })
      .from(schema.jobChecklistItems).where(and(inArray(schema.jobChecklistItems.jobId, jobIds), sql`${schema.jobChecklistItems.position} >= 0`))
      .groupBy(schema.jobChecklistItems.jobId),
  ]);
  const map = new Map<string, { crew: number; tasks: number }>(jobIds.map((id) => [id, { crew: 0, tasks: 0 }]));
  for (const r of crew) if (r.jobId) map.get(r.jobId)!.crew = r.n;
  for (const r of tasks) map.get(r.jobId)!.tasks = r.n;
  return map;
}

export function setupSteps(job: JobLike, f: { crew: number; tasks: number }, base: string): SetupStep[] {
  const started = job.status !== "scheduled";
  return [
    { key: "accepted", title: "Quote accepted", hint: "The customer accepted; the job was created.", href: `${base}#details`, done: true },
    { key: "manager", title: "Pick the manager", hint: "Who runs the schedule, crew and task list.", href: `${base}#manager`, done: managersOf(job).length > 0 },
    { key: "schedule", title: "Set the schedule", hint: "Start and end dates, work hours, and book the crew.", href: `${base}#checklist`, done: started || Boolean(job.startDate && job.endDate && f.crew > 0) },
    { key: "tasks", title: "Create the task list", hint: "The specific steps for this job, with who does them and when.", href: `${base}#checklist`, done: started || f.tasks > 0 },
    { key: "approve", title: "Approve the task list", hint: "Check it over; the crew can't tick anything off until it's approved.", href: `${base}#checklist`, done: Boolean(job.checklistApprovedAt) },
    { key: "start", title: "Ready to start", hint: "The crew starts on the first day; the customer is told.", href: `${base}#details`, done: started },
  ];
}

export async function jobSetups(jobs: JobLike[], slug: string) {
  const f = await facts(jobs.map((j) => j.id));
  return new Map(jobs.map((j) => [j.id, setupSteps(j, f.get(j.id)!, `/b/${slug}/jobs/${j.id}`)]));
}
