import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { db, schema } from "@/db";
import { can, requireBusinessPage } from "@/lib/session";
import { checklistFor, checklistProgress, hoursGrid, planStart, plannerDay } from "@/lib/checklist";
import { HoursGrid } from "@/components/HoursGrid";
import { businessTz, fmtYmd, localDay } from "@/lib/calendar";
import { fullName } from "@/lib/names";
import { label } from "@/lib/format";
import { usualTravel } from "@/lib/travel";
import { Badge } from "@/components/Badge";
import { ActionForm } from "@/components/ActionForm";
import { JobChecklist } from "@/components/JobChecklist";
import { PlanGantt } from "@/components/PlanGantt";
import { CrewDayPlanner } from "@/components/CrewDayPlanner";
import { addTimeline, saveAsTemplate, saveInstructions } from "@/app/checklist-actions";
import { setJobManager } from "@/app/staff-actions";

export const metadata = { title: "Job plan" };

const { jobs, contacts, users, userBusinesses } = schema;

/**
 * The plan for a job: who runs it, direct instructions for the crew, the checklist (set-up,
 * protection, materials, the exact scope, finish) with dates and who, a Gantt chart, and each
 * person's day in 30-minute steps including travel, prep and material pickups.
 */
export default async function JobPlan({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<{ day?: string; more?: string }> }) {
  const [{ slug, id }, { day: dayParam, more }] = await Promise.all([params, searchParams]);
  const { business: b, user } = await requireBusinessPage(slug);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [row] = await db.select({ job: jobs, c: contacts }).from(jobs).innerJoin(contacts, eq(contacts.id, jobs.contactId)).where(and(eq(jobs.id, id), eq(jobs.businessId, b.id)));
  if (!row) notFound();
  const { job, c } = row;
  const tz = businessTz(b);
  const today = localDay(new Date(), tz);

  const list = await checklistFor(job);
  const plan = await plannerDay(b, job, dayParam);
  const extra = Math.min(30, Math.max(0, Number(more) || 0));
  const hours = await hoursGrid(b, job, list, extra);
  const tickers = [...new Set(list.map((i) => i.doneById).filter((x): x is string => Boolean(x)))];
  const people = new Map((tickers.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, tickers)) : []).map((u) => [u.id, u.name]));
  const progress = checklistProgress(list);
  // Anyone on the team with access to this business can run the job.
  const team = await db
    .selectDistinct({ id: users.id, name: users.name, role: users.role })
    .from(users)
    .leftJoin(userBusinesses, and(eq(userBusinesses.userId, users.id), eq(userBusinesses.businessId, b.id)))
    .where(and(eq(users.active, true), or(eq(users.role, "owner"), eq(userBusinesses.businessId, b.id))))
    .orderBy(asc(users.name));
  const manager = team.find((t) => t.id === job.managerId);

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

      <section className="card flex flex-wrap items-end justify-between gap-3" id="manager">
        <div>
          <div className="card-title mb-0">Job manager</div>
          <p className="text-xs text-muted">Runs this job: books the crew&apos;s time, keeps the timeline and checklist on track. A crew lead picked here can do this from the Field app.</p>
        </div>
        <ActionForm action={setJobManager.bind(null, b.slug, job.id)} submit="Save" className="flex items-end gap-2">
          <label className="field">Managed by
            <select name="managerId" className="input w-56" defaultValue={job.managerId ?? ""}>
              <option value="">Nobody yet</option>
              {team.map((t) => <option key={t.id} value={t.id}>{t.name} ({label(t.role)})</option>)}
            </select>
          </label>
        </ActionForm>
        {!manager && <p className="w-full text-xs text-bad">No one is managing this job yet.</p>}
      </section>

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

      <section className="card space-y-3" id="timeline">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="card-title mb-0">Timeline</div>
            <p className="text-xs text-muted">
              Suggested when the job was created from the quote: materials the day before, prep and travel on day 1, the work over the quoted labour, then finish. Planned days move with the job&apos;s start date.
              {!job.startDate && <> No work booked yet, so it assumes the job starts <b>{fmtYmd(planStart(job, today), { weekday: "short", month: "short", day: "numeric" })}</b>.</>}
            </p>
          </div>
          {!list.some((i) => i.startDate) && <ActionForm action={addTimeline.bind(null, job.id)} submit="Suggest a timeline" pendingText="Adding…">{null}</ActionForm>}
        </div>
        <PlanGantt list={list} staff={plan.staff} today={today} />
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
        <JobChecklist jobId={job.id} list={list} canEdit people={people} staff={plan.staff} />
      </section>

      <section className="card space-y-3" id="hours">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="card-title mb-0">Crew hours</div>
            <p className="text-xs text-muted">Set each person&apos;s hours on site for each day, in 30-minute steps. {manager ? `${manager.name} runs this job.` : "Pick a job manager above to run this."}</p>
          </div>
          <a className="btn-ghost text-xs" href={`?more=${extra + 7}#hours`}>+ 7 more days</a>
        </div>
        <HoursGrid slug={b.slug} jobId={job.id} days={hours.days} staff={plan.staff} cells={hours.cells} today={today} />
      </section>

      <section className="card space-y-3" id="planner">
        <div>
          <div className="card-title mb-0">Day view</div>
          <p className="text-xs text-muted">One day at a time: on site, prep, travel, material pickups and breaks for each person. Grey bars are their bookings on other jobs.</p>
        </div>
        <CrewDayPlanner slug={b.slug} jobId={job.id} day={plan.day} staff={plan.staff} blocks={plan.blocks} tasks={list.filter((i) => !i.doneAt).map((i) => ({ id: i.id, label: i.label }))} planDays={plan.planDays} usual={await usualTravel(b.id, job.id)} />
      </section>
      <p className="text-xs text-muted">Status: {label(job.status)}. Change it on the Jobs page.</p>
    </div>
  );
}
