import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, gt, inArray, lt } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireBusinessPage } from "@/lib/session";
import { checklistFor, checklistProgress } from "@/lib/checklist";
import { atLocal, addDays, businessTz, localDay, occurrences } from "@/lib/calendar";
import { fullName } from "@/lib/names";
import { label } from "@/lib/format";
import { Badge } from "@/components/Badge";
import { ActionForm } from "@/components/ActionForm";
import { JobChecklist } from "@/components/JobChecklist";
import { PlanGantt } from "@/components/PlanGantt";
import { CrewDayPlanner, type DayBlock } from "@/components/CrewDayPlanner";
import { saveAsTemplate, saveInstructions } from "@/app/checklist-actions";
import { can } from "@/lib/session";
import { usualTravel } from "@/lib/travel";

export const metadata = { title: "Job plan" };

const { jobs, contacts, scheduleEvents, eventStaff, staffMembers, users } = schema;

/**
 * The office's plan for a job: direct instructions for the crew, the checklist (set-up, protection,
 * materials, the exact scope, finish) with dates and who, a Gantt chart, and each person's day in
 * 30-minute steps including travel and material pickups.
 */
export default async function JobPlan({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<{ day?: string }> }) {
  const [{ slug, id }, { day: dayParam }] = await Promise.all([params, searchParams]);
  const { business: b, user } = await requireBusinessPage(slug);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [row] = await db.select({ job: jobs, c: contacts }).from(jobs).innerJoin(contacts, eq(contacts.id, jobs.contactId)).where(and(eq(jobs.id, id), eq(jobs.businessId, b.id)));
  if (!row) notFound();
  const { job, c } = row;
  const tz = businessTz(b);
  const today = localDay(new Date(), tz);

  const list = await checklistFor(job);
  const staff = await db.select().from(staffMembers).where(and(eq(staffMembers.businessId, b.id), eq(staffMembers.active, true))).orderBy(asc(staffMembers.name));
  const tickers = [...new Set(list.map((i) => i.doneById).filter((x): x is string => Boolean(x)))];
  const people = new Map((tickers.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, tickers)) : []).map((u) => [u.id, u.name]));
  const progress = checklistProgress(list);

  // Days with time booked on this job, and the chosen day (default: today if booked, else the next booked day, else the job's start).
  const jobEvents = await db.select().from(scheduleEvents).where(eq(scheduleEvents.jobId, job.id)).orderBy(asc(scheduleEvents.startsAt));
  const planDays = [...new Set(jobEvents.flatMap((e) => occurrences(e, tz).map((o) => o.day)))].sort();
  const day = dayParam && /^\d{4}-\d{2}-\d{2}$/.test(dayParam) ? dayParam : planDays.includes(today) ? today : planDays.find((d) => d > today) ?? job.startDate ?? today;
  const dayStart = atLocal(day, "00:00", tz);
  const dayEnd = atLocal(addDays(day, 1), "00:00", tz);
  const booked = await db
    .select({ e: scheduleEvents, staffId: eventStaff.staffId })
    .from(eventStaff)
    .innerJoin(scheduleEvents, eq(scheduleEvents.id, eventStaff.eventId))
    .where(and(eq(scheduleEvents.businessId, b.id), lt(scheduleEvents.startsAt, dayEnd), gt(scheduleEvents.endsAt, dayStart)));
  const mins = (d: Date) => Math.round((d.getTime() - dayStart.getTime()) / 60000);
  const blocks: DayBlock[] = booked.flatMap(({ e, staffId }) =>
    occurrences(e, tz)
      .filter((o) => o.day === day)
      .map((o) => ({ eventId: e.id, staffId, type: e.type, title: e.title, from: Math.max(0, mins(o.start)), to: Math.min(24 * 60, mins(o.end)), thisJob: e.jobId === job.id })),
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href={`/b/${b.slug}/jobs`} className="text-sm text-muted hover:text-ink">← Jobs</Link>
          <h1 className="mt-1 text-2xl font-bold">
            {job.number && <span className="mr-2 rounded bg-panel px-1.5 align-middle font-mono text-sm font-semibold">{job.number}</span>}
            {job.name}
          </h1>
          <p className="text-sm text-muted">
            <Badge value={job.status} /> {fullName(c) || c.phone} {job.address ? `· ${job.address}` : ""} · Checklist {progress.done}/{progress.total}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          {job.leadId && <Link className="btn-ghost" href={`/b/${b.slug}/leads/${job.leadId}`}>Request and quote</Link>}
          <Link className="btn-ghost" href={`/field/${job.id}`}>What the crew sees</Link>
        </div>
      </div>

      <section className="card space-y-2">
        <div>
          <div className="card-title mb-0">Instructions for the crew</div>
          <p className="text-xs text-muted">Shown at the top of the job in the Field app. Be specific: which walls or rooms, colours and products, access, what not to touch.</p>
        </div>
        <ActionForm action={saveInstructions.bind(null, job.id)} submit="Save instructions" className="space-y-2">
          <textarea name="instructions" className="input text-sm" rows={5} maxLength={5000} defaultValue={job.crewInstructions ?? ""}
            placeholder={/paint/i.test(b.trade) ? "Living room: north wall only (behind the couch), 2 coats Benjamin Moore Hale Navy HC-154, eggshell. Ceiling and trim are NOT included. Customer's dog is in the back yard; use the side door." : "Exactly what to do, where, with which materials, and anything to avoid."} />
        </ActionForm>
      </section>

      <section className="card space-y-3" id="checklist">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="card-title mb-0">Checklist</div>
            <p className="text-xs text-muted">The crew ticks these off in the Field app so you know the job was done right. Scope lines come from the accepted quote and approved change orders.</p>
          </div>
          {can(user, "manage_business") && (
            <ActionForm action={saveAsTemplate.bind(null, job.id)} submit={`Use as default for new ${b.name} jobs`} pendingText="Saving…" className="text-xs">{null}</ActionForm>
          )}
        </div>
        <JobChecklist jobId={job.id} list={list} canEdit people={people} staff={staff} />
      </section>

      <section className="card space-y-3" id="timeline">
        <div>
          <div className="card-title mb-0">Timeline</div>
          <p className="text-xs text-muted">The checklist items that have dates, as a Gantt chart.</p>
        </div>
        <PlanGantt list={list} staff={staff} today={today} />
      </section>

      <section className="card space-y-3" id="planner">
        <div>
          <div className="card-title mb-0">Crew schedule</div>
          <p className="text-xs text-muted">Book each person&apos;s time on this job in 30-minute steps, including travel and material pickups. Grey bars are their bookings on other jobs.</p>
        </div>
        <CrewDayPlanner slug={b.slug} jobId={job.id} day={day} staff={staff} blocks={blocks} tasks={list.filter((i) => !i.doneAt).map((i) => ({ id: i.id, label: i.label }))} planDays={planDays} usual={await usualTravel(b.id, job.id)} />
      </section>
      <p className="text-xs text-muted">Status: {label(job.status)}. Change it on the Jobs page.</p>
    </div>
  );
}
