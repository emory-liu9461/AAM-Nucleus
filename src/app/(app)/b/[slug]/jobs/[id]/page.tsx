import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { db, schema } from "@/db";
import { can, requireBusinessPage } from "@/lib/session";
import { bookedCrewHours, checklistFor, checklistProgress, hoursGrid, jobCrewIds, planStart, plannerDay, workHoursNeeded } from "@/lib/checklist";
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
import { addTimeline, fillTimeline, saveAsTemplate } from "@/app/checklist-actions";
import { setJobManager } from "@/app/staff-actions";
import { JobWindowForm } from "@/components/JobWindowForm";

export const metadata = { title: "Job plan" };

const { jobs, contacts, users, userBusinesses } = schema;

/**
 * The plan for a job: who runs it, the crew's instructions as one checklist (set-up, protection,
 * materials, the exact scope, finish) with date, time and who for each item, shown as a list and
 * as a Gantt chart in the same order, each person's hours per day, and each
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
  const jobCrew = await jobCrewIds(job.id, list);
  const plan = await plannerDay(b, job, dayParam);
  const extra = Math.min(30, Math.max(0, Number(more) || 0));
  const hours = await hoursGrid(b, job, list, extra);
  const needed = await workHoursNeeded(job);
  const booked = await bookedCrewHours(b, job.id);
  const window = { from: job.startDate ?? hours.days[0], to: job.endDate ?? hours.days[hours.days.length - 1] };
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
  const undated = list.filter((i) => !i.startDate && !i.doneAt && i.position >= 0).length;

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

      <section className="card min-w-0 space-y-4" id="checklist">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="card-title mb-0">Crew instructions &amp; checklist</div>
            <p className="text-xs text-muted">
              This is what the crew follows: every item has a time and a person, the crew ticks them off in the Field app, and the chart below shows the same items in the same order.
              Scope lines come from the accepted quote and approved change orders; planned days move with the job&apos;s start date.
              {!job.startDate && <> No work booked yet, so it assumes the job starts <b>{fmtYmd(planStart(job, today), { weekday: "short", month: "short", day: "numeric" })}</b>.</>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            {!list.some((i) => i.startDate) && <ActionForm action={addTimeline.bind(null, job.id)} submit="Suggest a timeline" pendingText="Adding…">{null}</ActionForm>}
            {undated > 0 && list.some((i) => i.startDate) && <ActionForm action={fillTimeline.bind(null, job.id)} submit={`Put ${undated} undated item${undated === 1 ? "" : "s"} on the timeline`} pendingText="Placing…">{null}</ActionForm>}
            {can(user, "manage_business") && <ActionForm action={saveAsTemplate.bind(null, job.id)} submit={`Use as default for new ${b.name} jobs`} pendingText="Saving…">{null}</ActionForm>}
          </div>
        </div>
        <PlanGantt list={list} staff={plan.staff} today={today} from={hours.days[0]} to={hours.days[hours.days.length - 1]} />
        <JobChecklist hours={needed ? { needed: needed.hours, booked, editHref: "#hours" } : null} jobCrew={jobCrew} jobId={job.id} list={list} canEdit people={people} staff={plan.staff} />
      </section>

      <section className="card space-y-3" id="hours">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="card-title mb-0">Dates &amp; crew hours</div>
            <p className="text-xs text-muted">Set the job&apos;s dates and how many crew hours the work needs, then assign those hours to people and days between the dates, in 30-minute steps. {manager ? `${manager.name} runs this job.` : "Pick a job manager above to run this."}</p>
          </div>
          <a className="btn-ghost text-xs" href={`?more=${extra + 7}#hours`}>+ 7 more days</a>
        </div>
        <JobWindowForm slug={b.slug} jobId={job.id} start={window.from} end={window.to} workHours={job.workHours} quoteHours={needed?.fromQuote ? needed.hours : null} />
        <HoursGrid slug={b.slug} jobId={job.id} days={hours.days} staff={plan.staff} cells={hours.cells} today={today} needed={needed} window={window} />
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

