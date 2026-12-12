import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { db, schema } from "@/db";
import { can, requireBusinessPage } from "@/lib/session";
import { bookedCrewHours, checklistFor, checklistProgress, jobCrewIds, jobWindow, workCrewIds, planStart, workHoursNeeded } from "@/lib/checklist";
import { crewHoursByPerson, crewReplies } from "@/lib/checklist-bookings";
import { businessTz, fmtYmd, localDay } from "@/lib/calendar";
import { fullName } from "@/lib/names";
import { label } from "@/lib/format";
import { Badge } from "@/components/Badge";
import { ActionForm } from "@/components/ActionForm";
import { JobChecklist } from "@/components/JobChecklist";
import { PlanGantt } from "@/components/PlanGantt";
import { addTimeline, fillTimeline, saveAsTemplate } from "@/app/checklist-actions";
import { setJobManager } from "@/app/staff-actions";
import { JobWindowForm } from "@/components/JobWindowForm";
import { managersOf } from "@/lib/field";
import { syncActualCost } from "@/lib/job-costing";
import { canApprove, canCheck, canConfirm, confirmsBoth, reviewState } from "@/lib/job-review";
import { JobReview } from "@/components/JobReview";
import { JobCostCard } from "@/components/JobCostCard";
import { JobInvoices } from "@/components/JobInvoices";
import { CopyButton } from "@/components/CopyButton";
import { appBase } from "@/lib/twilio";
import { headers } from "next/headers";
import { updateJob } from "@/app/actions";
import { jobStatus } from "@/db/schema";
import { isDone } from "@/lib/job-paid";

export const metadata = { title: "Job plan" };

const { jobs, contacts, users, userBusinesses, staffMembers } = schema;

/**
 * The plan for a job: who runs it, the crew's instructions as one checklist (set-up, protection,
 * materials, the exact scope, finish) with date, time and who for each item, shown as a list and
 * as a Gantt chart in the same order, each person's hours per day, and each
 * person's day in 30-minute steps including travel, prep and material pickups.
 */
export default async function JobPlan({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const { business: b, user } = await requireBusinessPage(slug);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [row] = await db.select({ job: jobs, c: contacts }).from(jobs).innerJoin(contacts, eq(contacts.id, jobs.contactId)).where(and(eq(jobs.id, id), eq(jobs.businessId, b.id)));
  if (!row) notFound();
  const { job, c } = row;
  const tz = businessTz(b);
  const today = localDay(new Date(), tz);

  const list = await checklistFor(job);
  const jobCrew = await jobCrewIds(job.id, list);
  const workCrew = await workCrewIds(job.id);
  const staff = await db.select({ id: staffMembers.id, name: staffMembers.name, color: staffMembers.color }).from(staffMembers).where(and(eq(staffMembers.businessId, b.id), eq(staffMembers.active, true))).orderBy(asc(staffMembers.name));
  const needed = await workHoursNeeded(job);
  const booked = await bookedCrewHours(b, job.id);
  const perPerson = await crewHoursByPerson(job.id, tz);
  const replies = await crewReplies(job.id, tz);
  const window = jobWindow(job, list, today);
  const tickers = [...new Set([...list.flatMap((i) => [i.doneById, i.returnedById]), job.reviewedById, job.confirmedById].filter((x): x is string => Boolean(x)))];
  const people = new Map((tickers.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, tickers)) : []).map((u) => [u.id, u.name]));
  const progress = checklistProgress(list);
  const money = can(user, "view_financials");
  const costing = await syncActualCost(job, tz);
  const costBy = [...new Set(costing.costs.map((x) => x.createdById).filter((x): x is string => Boolean(x)))];
  const costNames = new Map((costBy.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, costBy)) : []).map((u) => [u.id, u.name]));
  // Anyone on the team with access to this business can run the job.
  const team = await db
    .selectDistinct({ id: users.id, name: users.name, role: users.role })
    .from(users)
    .leftJoin(userBusinesses, and(eq(userBusinesses.userId, users.id), eq(userBusinesses.businessId, b.id)))
    .where(and(eq(users.active, true), or(eq(users.role, "owner"), eq(userBusinesses.businessId, b.id))))
    .orderBy(asc(users.name));
  const managers = managersOf(job).map((id) => team.find((t) => t.id === id)).filter((t): t is (typeof team)[number] => Boolean(t));
  const undated = list.filter((i) => !i.startDate && !i.doneAt && i.position >= 0).length;

  const review = reviewState(job, list);
  const reviewBox = (
    <JobReview jobId={job.id} {...review} me={{ check: canCheck(user, job), confirm: canConfirm(user), both: confirmsBoth(user, job) }} managers={managers.map((m) => m.name)}
      reviewed={{ by: job.reviewedById ? people.get(job.reviewedById) ?? null : null, note: job.reviewNote, when: job.reviewedAt ? job.reviewedAt.toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null }}
      confirmed={{ by: job.confirmedById ? people.get(job.confirmedById) ?? null : null, note: job.confirmNote, when: job.confirmedAt ? job.confirmedAt.toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null }} />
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
          {can(user, "manage_invoices") && <a className="btn-ghost" href="#invoices">Invoices &amp; payments</a>}
          <a className="btn-ghost" href="#customer-view">👁 What the customer sees</a>
          <Link className="btn-ghost" href={`/field/${job.id}`}>What the crew sees</Link>
        </div>
      </div>

      <details className="card" id="customer-view" data-customer-view>
        <summary className="cursor-pointer">
          <span className="card-title">👁 What the customer sees</span>
          <span className="ml-2 text-xs text-muted">The project page their update link opens: progress, schedule and updates, live.</span>
        </summary>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <a className="btn-ghost" href={`/p/${job.portalToken}`} target="_blank" rel="noreferrer" data-customer-link>Open it as the customer ↗</a>
          <span className="flex items-center gap-1 text-xs text-muted"><CopyButton value={`${appBase(await headers())}/p/${job.portalToken}`} /> the customer&apos;s link</span>
        </div>
        <div className="mt-3 flex justify-center rounded-lg bg-bg p-3">
          <iframe src={`/p/${job.portalToken}`} title="The customer's project page" loading="lazy" className="h-[720px] w-[390px] max-w-full rounded-2xl border-4 border-line bg-white" />
        </div>
      </details>

      <section className="card space-y-2" id="details">
        <div>
          <div className="card-title mb-0">Job details</div>
          <p className="text-xs text-muted">
            Dates are set in the <a className="text-accent hover:underline" href="#checklist">plan</a>
            {can(user, "manage_invoices") ? <>; invoices, payments and Fully paid are under <a className="text-accent hover:underline" href="#invoices">Invoices &amp; payments</a></> : null}.
          </p>
        </div>
        <form action={updateJob.bind(null, b.slug, job.id)} className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5" data-job-details>
          <label className="field">Status
            <select className="input" name="status" defaultValue={job.status}>
              {jobStatus.enumValues.map((s) => {
                const ownerOnly = s === "completed" && !isDone(job.status) && user.role !== "owner";
                const auto = s === "closed" && job.status !== "closed";
                return <option key={s} value={s} disabled={ownerOnly || auto}>{label(s)}{ownerOnly ? " (owner confirms)" : auto ? " (completed + fully paid)" : ""}</option>;
              })}
            </select>
          </label>
          {money && (
            <>
              <label className="field">Contract ($)<input className="input" name="contractValue" inputMode="decimal" defaultValue={job.contractValue / 100} /></label>
              <label className="field">Est. cost ($)<input className="input" name="estimatedCost" inputMode="decimal" defaultValue={job.estimatedCost / 100} /></label>
              <label className="field" title="Filled in from receipts and crew hours once the job has any (Job costing below)">Actual cost ($)<input className="input" name="actualCost" inputMode="decimal" defaultValue={job.actualCost / 100} /></label>
            </>
          )}
          <div className="flex items-end"><button className="btn w-full">Save</button></div>
        </form>
      </section>

      {(review.stage === "ready" || review.stage === "checked") && <section className="card" id="review">{reviewBox}</section>}

      <section className="card space-y-2" id="manager">
        <div>
          <div className="card-title mb-0">Job managers</div>
          <p className="text-xs text-muted">They run this job: book the crew&apos;s time, keep the timeline and checklist on track. Pick one or more; a crew lead picked here can do this from the Field app.</p>
        </div>
        <ActionForm action={setJobManager.bind(null, b.slug, job.id)} submit="Save managers" className="space-y-2">
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm" role="group" aria-label="Managed by">
            {team.map((t) => (
              <label key={t.id} className="flex items-center gap-1.5">
                <input type="checkbox" name="managerIds" value={t.id} defaultChecked={managersOf(job).includes(t.id)} className="h-4 w-4" />
                {t.name} <span className="text-xs text-muted">({label(t.role)})</span>
              </label>
            ))}
          </div>
        </ActionForm>
        {managers.length ? <p className="text-xs text-muted">Managed by {managers.map((m) => m.name).join(", ")}.</p> : <p className="text-xs text-bad">No one is managing this job yet.</p>}
      </section>

      <section className="card min-w-0 space-y-4" id="checklist">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="card-title mb-0">Crew instructions &amp; checklist</div>
            <p className="text-xs text-muted">
              This is what the crew follows and their schedule: an item with a time and crew books those people (calendar invites included), the crew ticks items off in the Field app, and the chart shows the same items in the same order.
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
        {review.stage !== "ready" && review.stage !== "checked" && reviewBox}
        <JobWindowForm slug={b.slug} jobId={job.id} start={window.from} end={window.to} workHours={job.workHours} quoteHours={needed?.fromQuote ? needed.hours : null} />
        <PlanGantt workCrew={workCrew} list={list} staff={staff} today={today} from={window.from} to={window.to} />
        <JobChecklist hours={needed ? { needed: needed.hours, booked, editHref: "#crew", fromQuote: needed.fromQuote } : null} perPerson={perPerson} jobCrew={jobCrew} workCrew={workCrew} jobId={job.id} list={list} canEdit people={people} staff={staff} replies={replies} slug={b.slug} tz={tz} reviewer={canApprove(user, job)} />
      </section>

      {can(user, "manage_invoices") && <JobInvoices b={b} user={user} job={job} base={appBase(await headers())} tz={tz} />}

      <section className="card min-w-0 space-y-3" id="costing">
        <div>
          <div className="card-title mb-0">{money ? "💰 Job costing" : "🧾 Receipts"}</div>
          <p className="text-xs text-muted">
            {money ? "What the job really costs: receipts the crew photograph (materials and other) plus every crew hour booked on it × their cost per hour, against the quote's estimate. It's saved as the job's actual cost." : "Receipts and invoices for this job."}
          </p>
        </div>
        <JobCostCard slug={b.slug} jobId={job.id} c={costing} money={money} meId={user.id} manage names={costNames} today={today} />
      </section>

    </div>
  );
}

