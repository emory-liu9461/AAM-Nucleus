import { managersOf } from "@/lib/field";
import { shownStatus } from "@/lib/schedule-confirm";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { sendReviewRequestNow } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { deleteJob } from "@/app/closeout-actions";
import { can, requireBusinessPage } from "@/lib/session";
import { tidyJobNames } from "@/lib/names";
import { fmtDate, label, money as fmtMoney, pct } from "@/lib/format";
import { Badge } from "@/components/Badge";
import { WorkForm } from "@/components/WorkForm";
import { JobTimeline } from "@/components/JobTimeline";
import { jobTimeline } from "@/lib/job-timeline";
import { JobSetup } from "@/components/JobSetup";
import { jobSetups } from "@/lib/job-setup";
import { businessTz } from "@/lib/calendar";
import { crewFor } from "@/lib/staff";
import { progressFor } from "@/lib/checklist";
import { nextStepFor, type ReviewStage } from "@/lib/job-review";
import { isDone } from "@/lib/job-paid";
import { checkWork, completeJob } from "@/app/checklist-actions";

const { jobs, contacts, invoices, payments, scheduleEvents, staffMembers } = schema;

export default async function JobsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ view?: string; deleted?: string }> }) {
  const [{ slug }, { view = "active", deleted }] = await Promise.all([params, searchParams]);
  const { business: b, user } = await requireBusinessPage(slug);
  await tidyJobNames(b.id);
  const money = can(user, "view_financials");
  const payer = can(user, "manage_invoices");
  const filter =
    view === "active" ? sql`${jobs.status} in ('scheduled','in_progress')` :
    view === "mine" ? sql`${jobs.status} in ('scheduled','in_progress') and ${user.id}::uuid = any(${jobs.managerIds})` :
    view === "ready" ? sql`${jobs.status} in ('scheduled','in_progress') and (${jobs.reviewedAt} is not null or (exists (select 1 from job_checklist_items i where i.job_id = ${jobs.id}) and not exists (select 1 from job_checklist_items i where i.job_id = ${jobs.id} and i.done_at is null)))` :
    view === "all" ? sql`true` : sql`${jobs.status} = ${view}`;
  const rows = await db
    .select({
      job: jobs,
      first: contacts.firstName,
      last: contacts.lastName,
      invoiced: sql<number>`(select coalesce(sum(amount),0) from ${invoices} where ${invoices.jobId} = ${jobs.id} and status <> 'void')`,
      paid: sql<number>`(select coalesce(sum(p.amount),0) from ${payments} p join ${invoices} i on i.id = p.invoice_id where i.job_id = ${jobs.id})`,
      review: sql<{ sent: string; clicked: string | null } | null>`(select json_build_object('sent', r.sent_at, 'clicked', r.clicked_at) from review_requests r where r.job_id = ${jobs.id})`,
    })
    .from(jobs)
    .innerJoin(contacts, eq(contacts.id, jobs.contactId))
    .where(and(eq(jobs.businessId, b.id), filter))
    .orderBy(desc(jobs.startDate))
    .limit(300);
  const tz = businessTz(b);
  const ids = rows.map((r) => r.job.id);
  const [events, staff] = await Promise.all([
    ids.length ? db.select().from(scheduleEvents).where(inArray(scheduleEvents.jobId, ids)).orderBy(asc(scheduleEvents.startsAt)) : Promise.resolve([]),
    db.select().from(staffMembers).where(eq(staffMembers.businessId, b.id)).orderBy(asc(staffMembers.name)),
  ]);
  const crews = await crewFor(events.map((e) => e.id));
  const progress = await progressFor(ids);
  const setups = await jobSetups(rows.filter((r) => r.job.status === "scheduled").map((r) => r.job), b.slug);
  const managerIds = [...new Set(rows.flatMap((r) => [...managersOf(r.job), ...(r.job.reviewedById ? [r.job.reviewedById] : [])]))];
  const managers = new Map((managerIds.length ? await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(inArray(schema.users.id, managerIds)) : []).map((u) => [u.id, u.name]));
  const openJobs = rows.filter((r) => ["scheduled", "in_progress"].includes(r.job.status)).map((r) => ({ id: r.job.id, name: r.job.name }));
  const now = new Date();
  // The two checks once the crew finish the checklist: the manager checks the work, then the owner confirms it's done.
  const stageOf = (job: (typeof rows)[number]["job"]): ReviewStage | null => {
    if (!["scheduled", "in_progress"].includes(job.status)) return null;
    if (job.reviewedAt) return "checked";
    const p = progress.get(job.id);
    return p && p.total > 0 && p.done === p.total ? "ready" : null;
  };
  const readyForMe = rows.filter((r) => { const st = stageOf(r.job); return st && nextStepFor(user, r.job, st); }).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1 text-sm">
        {["active", "mine", "ready", "completed", "closed", "cancelled", "all"].map((v) => (
          <a key={v} href={`?view=${v}`} className={`rounded-lg px-3 py-1 ${view === v ? "bg-panel font-semibold border border-line" : "text-muted"}`}>{v === "mine" ? "Managed by me" : v === "ready" ? "Ready to check" : v === "completed" ? "Completed (unpaid)" : label(v)}</a>
        ))}
      </div>
      {deleted && <p className="card border-good/50 bg-good/5 text-sm" data-job-deleted>🗑 Deleted {deleted}.</p>}
      {readyForMe > 0 && view !== "ready" && (
        <a href="?view=ready" className="card block border-good/50 bg-good/10 text-sm" data-ready-count={readyForMe}>
          <span className="font-semibold text-good">✅ {readyForMe} job{readyForMe === 1 ? " is" : "s are"} waiting for your check</span>: the crew finished the checklist. The manager checks the work, then the owner confirms it&apos;s done →
        </a>
      )}
      <div className="space-y-3">
        {rows.length === 0 && <div className="card text-center text-sm text-muted">No jobs here. Jobs are created when a lead is marked Won.</div>}
        {rows.map(({ job, first, last, invoiced, paid, review }) => {
          const cost = job.actualCost || job.estimatedCost;
          const margin = job.contractValue ? (job.contractValue - cost) / job.contractValue : null;
          return (
            <details key={job.id} className="card">
              <summary className="flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-1">
                <span className="min-w-0 flex-1 font-medium">{job.number && <span className="mr-1.5 rounded bg-bg px-1.5 font-mono text-xs font-semibold">{job.number}</span>}{job.name}<a className="ml-2 text-xs font-normal text-muted hover:underline" href={`/b/${b.slug}/contacts/${job.contactId}`}>{first} {last}</a>
                  <a className="ml-2 rounded bg-accent/10 px-1.5 py-0.5 text-xs font-medium text-accent hover:underline" href={`/b/${b.slug}/jobs/${job.id}`}>Plan &amp; checklist{progress.get(job.id) ? ` ${progress.get(job.id)!.done}/${progress.get(job.id)!.total}` : ""} →</a>
                  <a className="ml-2 text-xs font-medium text-accent hover:underline" href={`/p/${job.portalToken}`} target="_blank" rel="noreferrer" title="The project page the customer's update link opens" data-customer-link={job.id}>👁 Customer view ↗</a>
                  <span className={`ml-2 text-xs font-normal ${managersOf(job).length ? "text-muted" : "text-bad"}`}>👤 {managersOf(job).length ? managersOf(job).map((id) => managers.get(id) ?? "Manager").join(", ") : "No manager"}</span></span>
                <Badge value={shownStatus(job)} />
                {isDone(job.status) && money && (
                  <span className={`text-xs font-medium ${job.paidAt ? "text-good" : "text-bad"}`} data-pay-state={job.paidAt ? "paid" : "owing"}>
                    {job.paidAt ? "✓ Fully paid" : Number(invoiced) - Number(paid) > 0 ? `${fmtMoney(Number(invoiced) - Number(paid))} owing` : "Not all billed yet"}
                  </span>
                )}
                {job.closeout && (
                  <span className={`text-xs font-medium ${job.closeout.balance === "to_agree" ? "text-bad" : "text-muted"}`} data-closeout-row={job.closeout.balance}>
                    🛑 Customer cancelled{job.closeout.balance === "to_agree" ? " · balance to agree" : ""}
                  </span>
                )}
                {money && <span className="text-sm">{fmtMoney(job.contractValue)}</span>}
                {money && <span className="text-xs text-muted">Billed {fmtMoney(Number(invoiced))} · Paid {fmtMoney(Number(paid))} · Margin {pct(margin)}{job.actualCost ? "" : " (est.)"}</span>}
                {!money && (job.startDate || job.endDate) && <span className="text-xs text-muted">{job.startDate ?? "?"} → {job.endDate ?? "?"}</span>}
                {setups.get(job.id) && !setups.get(job.id)!.slice(0, -1).every((x) => x.done) && <JobSetup steps={setups.get(job.id)!} compact />}
                {!isDone(job.status) && job.status !== "cancelled" && (
                  <div className="w-full">
                    <JobTimeline t={jobTimeline(events.filter((e) => e.jobId === job.id), crews, job.name, tz, now)} tz={tz} href={`/b/${b.slug}/jobs/${job.id}#checklist`} />
                  </div>
                )}
                {(() => {
                  const st = stageOf(job);
                  if (!st) return null;
                  const step = nextStepFor(user, job, st);
                  const mgr = managersOf(job).map((id) => managers.get(id)).filter(Boolean).join(" or ") || "a manager";
                  const text = st === "ready"
                    ? `✅ Checklist complete: all ${progress.get(job.id)?.total ?? 0} items done. ${step ? "Ready for your check" : `Waiting for ${mgr} to check the work`}`
                    : `🔎 Work checked by ${(job.reviewedById && managers.get(job.reviewedById)) || "the manager"}. ${step ? "Confirm the job is done" : "Waiting for the owner to confirm it's done"}`;
                  return (
                    <div className="flex w-full flex-wrap items-center gap-2 rounded-lg border border-good/50 bg-good/10 px-3 py-2 text-sm" data-ready={job.id} data-stage={st}>
                      <span className="min-w-0 flex-1 font-medium text-good">{text}</span>
                      {step && <a className="text-xs text-accent hover:underline" href={`/b/${b.slug}/jobs/${job.id}#review`}>Check the work</a>}
                      {step === "check" && <ActionForm action={checkWork.bind(null, job.id)} submit="✓ Work checked" pendingText="Saving…" confirm={`Mark the work on ${job.name} checked? The owner then confirms the job is done.`}>{null}</ActionForm>}
                      {(step === "confirm" || step === "both") && <ActionForm action={completeJob.bind(null, job.id)} submit="✓ Confirm job done" pendingText="Completing…" confirm={`Confirm ${job.name} is done and move it to Completed? The customer gets the completed message and review link if they're on.`}>{null}</ActionForm>}
                    </div>
                  );
                })()}
              </summary>
              <p className="mt-3 text-sm">
                <a className="font-medium text-accent hover:underline" href={`/b/${b.slug}/jobs/${job.id}#details`} data-edit-job={job.id}>Change the status{money ? ", contract and costs" : ""} in the job →</a>
                <span className="text-xs text-muted"> Dates are set in its plan{payer ? ", payments under Invoices & payments" : ""}.</span>
              </p>
              {user.role === "owner" && Number(paid) === 0 && (
                <ActionForm action={deleteJob.bind(null, b.slug, job.id, "list")} submit="🗑 Delete job" pendingText="Deleting…" className="mt-2" buttonClassName="text-xs font-medium text-bad hover:underline" confirm={`Delete ${job.number ?? job.name} for good? Its plan, bookings, bills and quotes go too. This can't be undone.`}>
                  <span data-delete-job={job.id} />
                  {job.leadId && <label className="mr-3 inline-flex items-center gap-1.5 text-xs text-muted"><input type="checkbox" name="deleteRequest" data-delete-request /> also delete its request</label>}
                </ActionForm>
              )}
              {job.address && <p className="mt-2 text-xs text-muted">Site: {job.address}</p>}
              <div className="mt-4 space-y-2 border-t border-line pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium">Schedule and crew</span>
                  <a className="text-xs text-accent hover:underline" href={`/b/${b.slug}/jobs/${job.id}#checklist`}>See and change it in the job →</a>
                </div>
                {["scheduled", "in_progress"].includes(job.status) && (
                  <details className="rounded-lg border border-line p-3">
                    <summary className="cursor-pointer text-sm font-semibold">+ Assign work</summary>
                    <div className="mt-3">
                      <WorkForm slug={b.slug} tz={tz} jobs={openJobs} staff={staff} defaultJobId={job.id} />
                    </div>
                  </details>
                )}
              </div>
              {isDone(job.status) && (
                <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-line pt-3 text-sm">
                  <span className="font-medium">Review</span>
                  {review ? (
                    <span className="text-muted">Requested {fmtDate(review.sent)}{review.clicked ? <> · <span className="text-good">customer opened the review link</span></> : " · not opened yet"}</span>
                  ) : (
                    <span className="text-muted">Not requested yet</span>
                  )}
                  <ActionForm action={sendReviewRequestNow.bind(null, b.slug, job.id)} submit={review ? "Send again" : "Ask for a review"} pendingText="Sending…" className="flex flex-wrap items-center gap-2"><span /></ActionForm>
                </div>
              )}
            </details>
          );
        })}
      </div>
    </div>
  );
}
