import { clearVisitChange } from "@/app/portal-actions";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { can, requireBusinessPage } from "@/lib/session";
import { jobQuote as findJobQuote, bookedCrewHours, checklistFor, checklistProgress, hm12, planGaps, jobCrewIds, jobWindow, workCrewIds, planStart, workHoursNeeded } from "@/lib/checklist";
import { crewHoursByPerson, crewReplies } from "@/lib/checklist-bookings";
import { businessTz, fmtYmd, localDay } from "@/lib/calendar";
import { fullName } from "@/lib/names";
import { channelsText, fmtDate, label, moneyExact } from "@/lib/format";

const dollars = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: cents % 100 ? 2 : 0 });
import { Badge } from "@/components/Badge";
import { ActionForm } from "@/components/ActionForm";
import { saveJobPrepGuide } from "@/app/workflow-actions";
import { jobPrepGuide, prepSuggestions, scheduleConfirmText } from "@/lib/workflow";
import { ChecklistApproval } from "@/components/ChecklistApproval";
import { QuoteChecks } from "@/components/QuoteChecks";
import { jobQuoteChecks } from "@/lib/quote-check";
import { MaterialsList } from "@/components/MaterialsList";
import { DeleteRequestBox, deleteJobConfirm } from "@/components/DeleteRequestBox";
import { materialsFor } from "@/lib/materials";
import { ChecklistTable, JobChecklist } from "@/components/JobChecklist";
import { PlanGantt } from "@/components/PlanGantt";
import { addTimeline, fillTimeline, saveAsTemplate } from "@/app/checklist-actions";
import { setJobCrew, setJobManager } from "@/app/staff-actions";
import { reviseJobPrice } from "@/app/quote-actions";
import { DAY_CHOICES, PREF_HOURS, hasPrefs, outsideHours, planSummary, prefsText, shownStatus } from "@/lib/schedule-confirm";
import { daysText, quoteDays } from "@/lib/quote-math";
import { markScheduleConfirmed, saveJobPrefs, sendScheduleToCustomer, startOnPreferred } from "@/app/schedule-actions";
import { changeOrdersForJob } from "@/lib/change-orders";
import { JobSetup } from "@/components/JobSetup";
import { lastChannel } from "@/lib/today";
import { weatherSeen, weatherTellCustomer } from "@/app/flow-actions";
import { JobCloseout } from "@/components/JobCloseout";
import { deleteJob } from "@/app/closeout-actions";
import { jobPaidTotal } from "@/lib/job-remove";
import { closeoutFigures } from "@/lib/closeout";
import { setupSteps } from "@/lib/job-setup";
import { JobWindowForm } from "@/components/JobWindowForm";
import { canPlan, managersOf } from "@/lib/field";
import { syncActualCost } from "@/lib/job-costing";
import { canApprove, canCheck, canConfirm, confirmsBoth, reviewState } from "@/lib/job-review";
import { JobReview } from "@/components/JobReview";
import { JobProvider } from "@/components/JobProvider";
import { jobProvider, providerMoney } from "@/lib/providers";
import { JobCostCard } from "@/components/JobCostCard";
import { JobInvoices } from "@/components/JobInvoices";
import { CopyButton } from "@/components/CopyButton";
import { appBase } from "@/lib/twilio";
import { headers } from "next/headers";
import { RecurringBox } from "@/components/RecurringBox";
import { recurringOffered, upcomingVisits } from "@/lib/recurring";
import { updateJob } from "@/app/actions";
import { jobStatus } from "@/db/schema";
import { currentBill, isDone, jobBills } from "@/lib/job-paid";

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
  const provider = can(user, "view_financials") ? await jobProvider(job.id) : null;
  const providerCash = provider ? await providerMoney(provider.pj) : null;

  const list = await checklistFor(job);
  const materials = await materialsFor(job);
  const pickerIds = [...new Set(materials.flatMap((m) => [m.pickedById, m.requestedById]).filter((x): x is string => Boolean(x)))];
  const pickers = new Map((pickerIds.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, pickerIds)) : []).map((u) => [u.id, u.name]));
  const approver = job.checklistApprovedById ? (await db.select({ name: users.name }).from(users).where(eq(users.id, job.checklistApprovedById)))[0]?.name ?? null : null;
  const jobCrew = await jobCrewIds(job.id, list);
  const workCrew = await workCrewIds(job.id);
  const staff = await db.select({ id: staffMembers.id, name: staffMembers.name, color: staffMembers.color }).from(staffMembers).where(and(eq(staffMembers.businessId, b.id), eq(staffMembers.active, true))).orderBy(asc(staffMembers.name));
  const showRecurring = Boolean(job.recurring) || (recurringOffered(b) && !["closed", "cancelled"].includes(job.status));
  const recurringVisits = job.recurring ? await upcomingVisits(job.id) : [];
  const wantsOften = showRecurring && job.leadId ? (await db.select({ i: schema.leads.intake }).from(schema.leads).where(eq(schema.leads.id, job.leadId)))[0]?.i?.frequency : undefined;
  const needed = await workHoursNeeded(job);
  const booked = await bookedCrewHours(b, job.id);
  const perPerson = await crewHoursByPerson(job.id, tz);
  const replies = await crewReplies(job.id, tz);
  const window = jobWindow(job, list, today);
  const tickers = [...new Set([...list.flatMap((i) => [i.doneById, i.returnedById]), job.reviewedById, job.confirmedById].filter((x): x is string => Boolean(x)))];
  const people = new Map((tickers.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, tickers)) : []).map((u) => [u.id, u.name]));
  const progress = checklistProgress(list);
  const money = can(user, "view_financials");
  // A new price waiting on a manager's approval or the customer's acceptance.
  const [priceChange] = money
    ? await db.select({ id: schema.quotes.id, number: schema.quotes.number, status: schema.quotes.status, price: schema.quotes.price }).from(schema.quotes)
        .where(and(eq(schema.quotes.jobId, job.id), eq(schema.quotes.revisesJob, true), inArray(schema.quotes.status, ["draft", "approved", "sent"]))).orderBy(desc(schema.quotes.createdAt)).limit(1)
    : [];
  // Change orders on the job (extras or credits), shown under the price; managed on the job's quote.
  const cos = money ? (await changeOrdersForJob(job.id)).filter((x) => x.status !== "void") : [];
  const [jobQuote] = money && cos.length
    ? await db.select({ id: schema.quotes.id }).from(schema.quotes).where(and(eq(schema.quotes.jobId, job.id), eq(schema.quotes.status, "accepted"))).orderBy(desc(schema.quotes.acceptedAt)).limit(1)
    : [];
  const coAccepted = cos.filter((x) => x.status === "accepted").reduce((sum, x) => sum + x.subtotal, 0);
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

  // Anyone booked on any of the job's time (on site, prep, travel…), for the setup steps.
  const [{ n: setupCrew }] = await db.select({ n: sql<number>`count(distinct ${schema.eventStaff.staffId})::int` }).from(schema.eventStaff)
    .innerJoin(schema.scheduleEvents, eq(schema.scheduleEvents.id, schema.eventStaff.eventId)).where(eq(schema.scheduleEvents.jobId, job.id));
  // Before the job is scheduled (task list not approved), the list is how the job is planned;
  // the timeline is generated from it once every task has dates and crew, then it's approved.
  const planning = job.status === "scheduled" && !job.checklistApprovedAt;
  const gaps = planGaps(list, workCrew);
  // The plan checked against the quote (days, crew hours) and the customer's dates and hours.
  const checks = !job.checklistApprovedAt && gaps.filled && canPlan(user, job) ? await jobQuoteChecks(b, job, list) : [];
  const approval = (
    <ChecklistApproval jobId={job.id} approvedAt={job.checklistApprovedAt} approvedBy={approver} canApprove={canPlan(user, job)} canUndo={job.status === "scheduled" && !list.some((i) => i.doneAt)} fmt={(d) => d.toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
      notReady={gaps.filled ? null : `Fill in dates and crew for every task first (${gaps.missing.length} to go). The timeline appears once they're all in, then you can approve.`}
      differences={checks.filter((c) => !c.ok).length} />
  );
  const plan = planSummary(list);
  // What the quote told the customer the work takes, to plan against.
  const quotedQ = planning ? await findJobQuote(job) : null;
  const quotedDays = quotedQ ? quoteDays(quotedQ) : null;
  const pickedCrew = staff.filter((p) => job.crewIds.includes(p.id));
  const review = reviewState(job, list);
  // Independent lookups, together: the bills (once it's complete, for people who see the money), the
  // close-out figures, payments so far (for Delete), the agreed close-out bill, and how the customer likes to be reached.
  const [bills, closeFig, paidSoFar, closeInv, [leadRow]] = await Promise.all([
    money && review.stage === "completed" ? jobBills(job.id) : Promise.resolve([]),
    can(user, "view_financials") && (job.closeout || job.status === "scheduled" || job.status === "in_progress") ? closeoutFigures(job) : Promise.resolve(null),
    user.role === "owner" ? jobPaidTotal(job.id) : Promise.resolve(0),
    job.closeout?.agreedInvoiceId ? db.select({ n: schema.invoices.number }).from(schema.invoices).where(eq(schema.invoices.id, job.closeout.agreedInvoiceId)).then((r) => r[0]?.n ?? null) : Promise.resolve(null),
    job.leadId ? db.select({ intake: schema.leads.intake, title: schema.leads.title, scope: schema.leads.scope, notes: schema.leads.notes }).from(schema.leads).where(eq(schema.leads.id, job.leadId)) : Promise.resolve([]),
  ]);
  // Once it's complete: the bill's link (the newest one still owing, or the newest) and how it was sent.
  const bill = currentBill(bills);
  const [billSent] = bill ? await db.select({ channels: schema.jobUpdates.channels }).from(schema.jobUpdates).where(and(eq(schema.jobUpdates.jobId, job.id), inArray(schema.jobUpdates.kind, ["invoice", "completed"]), eq(schema.jobUpdates.note, bill.inv.number))).orderBy(desc(schema.jobUpdates.createdAt)).limit(1) : [];
  const invoiceLine = bill ? { number: bill.inv.number, href: `/pay/${bill.inv.payToken}`, owing: bill.left > 0 ? moneyExact(bill.left) : null, sent: channelsText(billSent?.channels) || null } : null;
  const reviewBox = (
    <JobReview jobId={job.id} {...review} invoice={invoiceLine} me={{ check: canCheck(user, job), confirm: canConfirm(user), both: confirmsBoth(user, job) }} managers={managers.map((m) => m.name)}
      reviewed={{ by: job.reviewedById ? people.get(job.reviewedById) ?? null : null, note: job.reviewNote, when: job.reviewedAt ? job.reviewedAt.toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null }}
      confirmed={{ by: job.confirmedById ? people.get(job.confirmedById) ?? null : null, note: job.confirmNote, when: job.confirmedAt ? job.confirmedAt.toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null }} />
  );

  // How the schedule goes out: text or email, starting from how the customer said they like to be reached.
  const canText = Boolean(c.phone?.trim()) && !c.smsOptOut;
  const prefers = leadRow?.intake?.contactMethod?.trim() || null;
  const prep = jobPrepGuide(b, job, leadRow);
  const prepIdeas = prepSuggestions(b, job, leadRow);
  const scheduleMsg = plan && job.status === "scheduled" && !job.scheduleConfirmedAt ? await scheduleConfirmText(b, job.id, plan) : "";
  // The way they asked to be reached, else the way they last heard from us, else a text.
  const last = await lastChannel(c.id);
  const wantsEmail = prefers ? /mail/i.test(prefers) : last === "email";
  const sendBy: "sms" | "email" | null = wantsEmail && c.email ? "email" : canText ? "sms" : c.email ? "email" : null;
  // Sending the schedule to the customer: up top and highlighted while it's the next step, in the plan once confirmed.
  const scheduleBox = (
    <section className={`card space-y-2 ${job.scheduleConfirmedAt ? "" : job.scheduleReply ? "border-2 border-bad/60 bg-bad/5" : "border-2 border-accent bg-accent/5 shadow-md"}`} id="customer-schedule" data-customer-schedule={shownStatus(job)} data-next-step={job.scheduleConfirmedAt ? undefined : "schedule"}>
            <div className="flex flex-wrap items-center gap-2">
              {!job.scheduleConfirmedAt && <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-white">➡️ Next step</span>}
              <div className="card-title mb-0">📨 Schedule for the customer</div>
            </div>
            {plan && <p className="text-sm">Planned: <b data-plan-summary>{plan.text}</b>{hasPrefs(job) ? <span className="text-muted"> · they asked for {prefsText(job) || "see the note"}</span> : null}</p>}
            {job.scheduleConfirmedAt ? (
              <p className="text-sm font-semibold text-good" data-schedule-confirmed>✓ The customer confirmed the schedule {job.scheduleConfirmedAt.toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}. The job is scheduled.</p>
            ) : (
              <>
                {job.scheduleReply && (
                  <div className="rounded-lg border border-bad/50 bg-bad/10 p-2 text-sm" data-schedule-reply>
                    <b className="text-bad">The customer asked for a change:</b> &ldquo;{job.scheduleReply}&rdquo;
                    <p className="text-xs text-muted">Undo the task list approval, change the plan, approve it again and send the new schedule.</p>
                  </div>
                )}
                <p className="text-sm text-muted">
                  {job.scheduleSentAt && !job.scheduleReply
                    ? `Sent ${job.scheduleSentAt.toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}. Waiting for the customer to confirm on their project page.`
                    : "Nothing is booked with the customer until they confirm. Send them the planned dates and hours: they confirm, or ask for a change, on their project page."}
                </p>
                {canPlan(user, job) && (
                  <div className="flex flex-wrap items-center gap-3">
                    <ActionForm action={sendScheduleToCustomer.bind(null, b.slug, job.id)} submit={job.scheduleSentAt ? "Send the schedule again" : "📨 Send the schedule to the customer"} pendingText="Sending…" className="flex flex-wrap items-center gap-3">
                      <div className="grid w-full gap-2 text-sm" data-schedule-homeowner>
                        <label className="field">What the homeowner is told
                          <textarea className="input w-full font-normal" name="message" rows={4} defaultValue={scheduleMsg} />
                          <span className="font-normal">Edit it for this customer. Your default wording is in Customer workflow → Settings.</span>
                        </label>
                        <label className="field">Before we arrive (their prep list)
                          <textarea className="input w-full font-normal" name="prepGuide" rows={Math.max(4, prep.rules.length + 1)} defaultValue={[...prep.rules, ...prepIdeas].join("\n")} />
                          <span className="font-normal">Fitted to this job{prepIdeas.length ? `, with ${prepIdeas.length} suggested for its rooms` : ""}. Saved to the job and shown on their project page.</span>
                        </label>
                        <label className="flex items-center gap-2 font-normal"><input type="checkbox" name="includePrep" defaultChecked={sendBy === "email"} /> Add the prep list to the message{sendBy === "sms" ? " (a long text costs more; it's on their project page either way)" : ""}</label>
                      </div>
                      <fieldset className="flex flex-wrap items-center gap-3 text-sm" data-schedule-channel>
                        <legend className="sr-only">How to send it</legend>
                        <span className="text-muted">Send by</span>
                        <label className={`flex items-center gap-1.5 ${canText ? "" : "text-muted"}`} title={canText ? c.phone ?? "" : c.smsOptOut ? "They opted out of texts" : "No mobile number on file"}>
                          <input type="radio" name="channel" value="sms" defaultChecked={sendBy === "sms"} disabled={!canText} required /> 💬 Text{c.phone ? <span className="text-xs text-muted">{c.phone}</span> : <span className="text-xs">(no number)</span>}
                        </label>
                        <label className={`flex items-center gap-1.5 ${c.email ? "" : "text-muted"}`} title={c.email ?? "No email on file"}>
                          <input type="radio" name="channel" value="email" defaultChecked={sendBy === "email"} disabled={!c.email} required /> ✉️ Email{c.email ? <span className="text-xs text-muted">{c.email}</span> : <span className="text-xs">(no email)</span>}
                        </label>
                        {prefers && <span className="text-xs text-muted">· they prefer {prefers}</span>}
                      </fieldset>
                    </ActionForm>
                    <form action={markScheduleConfirmed.bind(null, b.slug, job.id)}><button className="text-xs text-accent hover:underline" data-mark-confirmed>They confirmed by phone: mark it confirmed</button></form>
                  </div>
                )}
              </>
            )}
          </section>
  );
  // Notes from the field (crew voice notes, provider notes), newest first.
  const fieldNotes = await db.select({ id: schema.jobUpdates.id, note: schema.jobUpdates.note, at: schema.jobUpdates.createdAt }).from(schema.jobUpdates)
    .where(and(eq(schema.jobUpdates.jobId, job.id), eq(schema.jobUpdates.kind, "note"))).orderBy(desc(schema.jobUpdates.createdAt)).limit(10);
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
            <Badge value={shownStatus(job)} /> {fullName(c) || c.phone} {job.address ? `· ${job.address}` : ""} · Checklist {progress.done}/{progress.total}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          {job.leadId && <Link className="btn-ghost" href={`/b/${b.slug}/leads/${job.leadId}`}>Request and quote</Link>}
          {can(user, "manage_invoices") && <a className="btn-ghost" href="#invoices">Invoices &amp; payments</a>}
          <a className="btn-ghost" href="#customer-view">👁 What the customer sees</a>
          <Link className="btn-ghost" href={`/field/${job.id}`}>What the crew sees</Link>
        </div>
      </div>

      {/* Not approved yet: up top, since nothing moves on until it is. */}
      {!job.checklistApprovedAt && !["completed", "closed", "cancelled"].includes(job.status) && <div id="approve-tasks">{approval}</div>}
      {job.visitChange && (
        <section className="card flex flex-wrap items-start justify-between gap-3 border-2 border-bad/60 bg-bad/5 text-sm" data-visit-change>
          <div className="min-w-0">
            <div className="font-semibold text-bad">📅 The customer asked to move a visit</div>
            <p>&ldquo;{job.visitChange}&rdquo;{job.visitChangeAt ? <span className="text-xs text-muted"> · {job.visitChangeAt.toLocaleString("en-US", { timeZone: businessTz(b), month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span> : null}</p>
            <p className="text-xs text-muted">Call or text them, move the visit on the schedule (they get the new time automatically), then clear this.</p>
          </div>
          <form action={clearVisitChange.bind(null, b.slug, job.id)}><button className="btn-ghost">✓ Sorted</button></form>
        </section>
      )}
      {job.customerNotes && (
        <section className="card text-sm" data-customer-notes>
          <div className="text-xs font-semibold uppercase text-muted">Customer&apos;s notes for the crew</div>
          <p className="whitespace-pre-line">{job.customerNotes}</p>
        </section>
      )}
      {job.status === "scheduled" && job.checklistApprovedAt && !job.scheduleConfirmedAt && scheduleBox}
      {closeFig && job.closeout && <JobCloseout slug={b.slug} job={job} f={closeFig} tz={businessTz(b)} invoiceNumber={closeInv} />}
      {job.weatherAlert && (job.status === "scheduled" || job.status === "in_progress") && (
        <section id="weather" className={`card space-y-2 border-amber-400/70 ${job.weatherAlertSeenAt ? "" : "bg-amber-50 dark:bg-amber-900/30"}`} data-weather>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="font-semibold">🌧️ Weather warning for this outdoor work</div>
            {job.weatherCheckedAt && <span className="text-xs text-muted">Forecast checked {fmtDate(job.weatherCheckedAt)}</span>}
          </div>
          <p className="text-sm">{job.weatherAlert}.</p>
          <p className="text-xs text-muted">Move it by dragging the booking on the <Link className="text-accent hover:underline" href={`/b/${b.slug}/schedule`}>Schedule</Link> (the whole plan moves), or keep the days and tell the customer.</p>
          <details>
            <summary className="cursor-pointer text-sm font-medium text-accent">Message {c.firstName || "the customer"} about the weather</summary>
            <ActionForm action={weatherTellCustomer.bind(null, b.slug, job.id)} submit="Send" pendingText="Sending…" className="mt-2 space-y-2">
              <input type="hidden" name="subject" value={`Weather and your project with ${b.name}`} />
              <textarea className="input" name="body" rows={3} defaultValue={`Hi ${c.firstName?.trim() || "there"}, the forecast shows ${job.weatherAlert.split(";")[0].replace(/^[^:]+: /, "")} on a day we're scheduled for your project. We'll keep an eye on it and let you know if we need to move a day. Any questions, just reply. ${b.name}`} />
            </ActionForm>
          </details>
          {!job.weatherAlertSeenAt && <form action={weatherSeen.bind(null, b.slug, job.id)}><button className="btn-ghost text-xs" data-weather-seen>Seen, keep the days</button></form>}
        </section>
      )}
      {fieldNotes.length > 0 && (
        <details className="card text-sm" id="notes" open={Date.now() - fieldNotes[0].at.getTime() < 2 * 864e5} data-field-notes>
          <summary className="cursor-pointer font-semibold">📝 Notes from the job ({fieldNotes.length}{fieldNotes.length === 10 ? "+" : ""})</summary>
          <ul className="mt-2 space-y-2">
            {fieldNotes.map((n) => <li key={n.id}><div className="whitespace-pre-wrap">{n.note}</div><div className="text-xs text-muted">{fmtDate(n.at)}</div></li>)}
          </ul>
        </details>
      )}
      {job.status === "scheduled" && <JobSetup steps={setupSteps(job, { crew: setupCrew, tasks: gaps.filled ? gaps.total : 0 }, `/b/${b.slug}/jobs/${job.id}`)} quick={`/b/${b.slug}/go/job/${job.id}`} />}

      <details className="card text-sm" id="prep-guide" data-job-prep>
        <summary className="cursor-pointer">
          <span className="card-title">🧹 Before we arrive: the customer&apos;s prep list</span>
          <span className="ml-2 text-xs text-muted">{prep.custom ? "Written for this job" : `Fitted to this job from your ${b.trade.toLowerCase()} list${prep.skipped.length ? ` (${prep.skipped.length} left out)` : ""}`}</span>
        </summary>
        <ActionForm action={saveJobPrepGuide.bind(null, b.slug, job.id)} submit="Save for this job" className="mt-3 grid gap-2">
          <textarea className="input w-full" name="prepGuide" rows={Math.max(5, prep.rules.length + 1)} defaultValue={prep.rules.join("\n")} />
          <p className="text-xs text-muted">One per line. Shown on the customer&apos;s project page until the job is done. Edit it for anything specific to this home (e.g. &ldquo;Move the piano away from the north wall&rdquo;).</p>
          {prepIdeas.length > 0 && (
            <fieldset className="space-y-1 rounded-lg border border-line p-2" data-prep-suggest>
              <legend className="px-1 text-xs font-semibold">💡 Suggested for this job ({prepIdeas.length})</legend>
              {prepIdeas.map((r) => <label key={r} className="flex items-start gap-2 text-xs"><input type="checkbox" name="suggest" value={r} defaultChecked className="mt-0.5" /> {r}</label>)}
              <p className="text-xs text-muted">From the {b.trade.toLowerCase()} rules for the rooms and work on this job. Ticked ones are added when you save.</p>
            </fieldset>
          )}
          {prep.skipped.length > 0 && !prep.custom && (
            <details className="text-xs text-muted"><summary className="cursor-pointer">Left out because they&apos;re for other kinds of work</summary><ul className="mt-1 list-disc pl-5">{prep.skipped.map((r) => <li key={r}>{r}</li>)}</ul></details>
          )}
          {prep.custom && <label className="flex items-center gap-2 text-xs"><input type="checkbox" name="reset" /> Go back to the automatic list (your business&apos;s rules fitted to this job)</label>}
        </ActionForm>
      </details>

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
        {priceChange && (
          <Link href={`/b/${b.slug}/quotes/${priceChange.id}`} className="flex flex-wrap items-center gap-2 rounded-lg border border-accent/50 bg-accent/10 px-3 py-2 text-sm" data-price-change={priceChange.status}>
            <span className="font-semibold text-accent">💲 Price change pending</span>
            <span>{dollars(job.contractValue)} → {dollars(priceChange.price)} ({priceChange.number}):</span>
            <span className="text-muted">{priceChange.status === "draft" ? "waiting for a manager to approve it" : priceChange.status === "approved" ? "approved, ready to send to the customer" : "sent, waiting for the customer to accept it"}</span>
            <span className="ml-auto text-accent">Open →</span>
          </Link>
        )}
        {/* Shown fixed; "Edit" opens the form so nothing changes by accident. */}
        <details className="group" data-job-details-box>
          <summary className="flex cursor-pointer list-none flex-wrap items-end gap-3 [&::-webkit-details-marker]:hidden">
            <dl className="grid flex-1 gap-3 group-open:hidden sm:grid-cols-4" data-job-details-view>
              <div><dt className="text-xs text-muted">Status</dt><dd className="font-semibold" data-view-status>{label(job.status)}</dd></div>
              {money && (
                <>
                  <div><dt className="text-xs text-muted">Contract</dt><dd className="font-semibold" data-view-contract>{dollars(job.contractValue)}</dd></div>
                  <div><dt className="text-xs text-muted">Est. cost</dt><dd className="font-semibold">{dollars(job.estimatedCost)}</dd></div>
                  <div><dt className="text-xs text-muted">Actual cost</dt><dd className="font-semibold">{dollars(job.actualCost)}</dd></div>
                </>
              )}
            </dl>
            {cos.length > 0 && (
              <div className="order-last w-full border-t border-line pt-2 group-open:hidden" data-change-orders-row={cos.length}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-xs text-muted">Change orders</span>
                  <span className="text-xs">Contract with approved changes: <b data-contract-with-changes>{dollars(job.contractValue + coAccepted)}</b> <span className="text-muted">before tax</span></span>
                </div>
                <ul className="mt-1 flex flex-wrap gap-1.5">
                  {cos.map((x) => (
                    <li key={x.id} data-co={x.status}>
                      <Link href={jobQuote ? `/b/${b.slug}/quotes/${jobQuote.id}#change-orders` : "#"} className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs hover:underline ${x.status === "accepted" ? "border-good/50 bg-good/10" : x.status === "declined" ? "border-line text-muted line-through" : "border-accent/50 bg-accent/10"}`}>
                        <span className="font-mono">{x.number.replace(/^.*-(CO\d+)$/, "$1")}</span>
                        <span>{x.title}</span>
                        <b>{x.subtotal < 0 ? "−" : "+"}{dollars(Math.abs(x.subtotal))}</b>
                        <span className="text-muted">· {x.status === "accepted" ? "approved" : x.status === "proposed" ? "not sent yet" : x.status === "sent" ? "waiting for the customer" : "declined"}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <span className="btn-ghost ml-auto group-open:hidden" data-edit-details>✏️ Edit</span>
            <span className="ml-auto hidden text-sm text-accent group-open:inline">Cancel</span>
          </summary>
        <form action={updateJob.bind(null, b.slug, job.id)} className="mt-3 grid gap-3 sm:grid-cols-3 lg:grid-cols-5" data-job-details>
          <label className="field">Status
            <select className="input" name="status" defaultValue={job.status}>
              {jobStatus.enumValues.map((s) => {
                const ownerOnly = s === "completed" && !isDone(job.status) && user.role !== "owner";
                const auto = s === "closed" && job.status !== "closed";
                const unapproved = s === "in_progress" && job.status !== "in_progress" && !job.checklistApprovedAt;
                return <option key={s} value={s} disabled={ownerOnly || auto || unapproved}>{label(s)}{ownerOnly ? " (owner confirms)" : auto ? " (completed + fully paid)" : unapproved ? " (approve the task list first)" : ""}</option>;
              })}
            </select>
          </label>
          {money && (
            <>
              <div className="field">Contract ($)
                <span className="input flex items-center bg-bg text-muted" data-contract-locked title="The price changes with a new quote the customer accepts">{dollars(job.contractValue)} 🔒</span>
              </div>
              <label className="field">Est. cost ($)<input className="input" name="estimatedCost" inputMode="decimal" defaultValue={job.estimatedCost / 100} /></label>
              <label className="field" title="Filled in from receipts and crew hours once the job has any (Job costing below)">Actual cost ($)<input className="input" name="actualCost" inputMode="decimal" defaultValue={job.actualCost / 100} /></label>
            </>
          )}
          <div className="flex items-end"><button className="btn w-full">Save</button></div>
        </form>
        {money && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-line p-3 text-sm" data-price-change-box>
            <span className="min-w-0 flex-1 text-muted">To change the contract price, make an updated quote. A manager approves it, it&apos;s sent to the customer, and the contract changes once they accept it.</span>
            {!priceChange && <form action={reviseJobPrice.bind(null, b.slug, job.id)}><button className="btn" data-change-price>💲 Change the price (new quote)</button></form>}
          </div>
        )}
        </details>
      </section>

      {showRecurring && <RecurringBox slug={b.slug} job={job} visits={recurringVisits} staff={staff} tz={tz} today={today} wants={wantsOften} />}

      {(review.stage === "ready" || review.stage === "checked") && <section className="card" id="review">{reviewBox}</section>}

      {provider && providerCash && <JobProvider slug={b.slug} pj={provider.pj} p={provider.p} money={providerCash} base={appBase(await headers())} canPay={can(user, "manage_invoices")} today={today} />}
      <section className="card space-y-2" id="manager">
        <div>
          <div className="card-title mb-0">👥 Staffing</div>
          <p className="text-xs text-muted">Who runs the job and who works on it. The manager starts as the person who made the quote; the crew picked here is ticked on every task in the plan below, where you untick anyone not on a task.</p>
        </div>
        <div className="text-xs font-semibold uppercase text-muted">Manager</div>
        {/* Fixed until "Change managers" is pressed. */}
        <details className="group" data-managers-box>
          <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 [&::-webkit-details-marker]:hidden">
            <span className="flex-1 text-sm group-open:hidden" data-managers-view>
              {managers.length ? <>Managed by <b>{managers.map((m) => m.name).join(", ")}</b></> : <span className="text-bad">No one is managing this job yet.</span>}
            </span>
            <span className="btn-ghost ml-auto group-open:hidden" data-change-managers>👤 Change managers</span>
            <span className="ml-auto hidden text-sm text-accent group-open:inline">Cancel</span>
          </summary>
        <ActionForm action={setJobManager.bind(null, b.slug, job.id)} submit="Save managers" className="mt-2 space-y-2" closeDetails>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm" role="group" aria-label="Managed by">
            {team.map((t) => (
              <label key={t.id} className="flex items-center gap-1.5">
                <input type="checkbox" name="managerIds" value={t.id} defaultChecked={managersOf(job).includes(t.id)} className="h-4 w-4" />
                {t.name} <span className="text-xs text-muted">({label(t.role)})</span>
              </label>
            ))}
          </div>
        </ActionForm>
        </details>
        <div className="pt-1 text-xs font-semibold uppercase text-muted">Crew</div>
        <details className="group" data-crew-box>
          <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 [&::-webkit-details-marker]:hidden">
            <span className="flex flex-1 flex-wrap gap-1.5 text-sm group-open:hidden" data-crew-view>
              {pickedCrew.length ? pickedCrew.map((p) => (
                <span key={p.id} className="inline-flex items-center gap-1.5 rounded-full border border-line px-2 py-0.5" data-crew-chip><span className="h-2 w-2 rounded-full" style={{ background: p.color }} />{p.name}</span>
              )) : <span className="text-bad">No crew picked yet.</span>}
            </span>
            <span className="btn-ghost ml-auto group-open:hidden" data-change-crew>👷 {pickedCrew.length ? "Change crew" : "Pick the crew"}</span>
            <span className="ml-auto hidden text-sm text-accent group-open:inline">Cancel</span>
          </summary>
          <ActionForm action={setJobCrew.bind(null, b.slug, job.id)} submit="Save crew" className="mt-2 space-y-2" closeDetails>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm" role="group" aria-label="Crew">
              {staff.map((p) => (
                <label key={p.id} className="flex items-center gap-1.5">
                  <input type="checkbox" name="crewIds" value={p.id} defaultChecked={job.crewIds.includes(p.id)} className="h-4 w-4" />
                  <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />{p.name}
                </label>
              ))}
              {!staff.length && <span className="text-muted">Add crew on the Staff page first.</span>}
            </div>
          </ActionForm>
        </details>
      </section>

      {planning && (
        <section className="card min-w-0 space-y-4" id="plan" data-plan-section>
          <div>
            <div className="card-title mb-0">📝 Plan the job</div>
            <p className="text-xs text-muted">Enter every task with its dates, times, crew and any notes. The timeline is generated from it, then the list is approved and the crew can start.</p>
          </div>
          <div className="space-y-2 rounded-lg border border-line p-3 text-sm" id="customer-wishes" data-customer-wishes={hasPrefs(job) ? "given" : "none"}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">🗓️ What the customer asked for</span>
              <span className={hasPrefs(job) ? "" : "text-muted"} data-prefs-text>{hasPrefs(job) ? prefsText(job) || "See the note" : "Not given yet (they're asked when they accept the quote online)."}</span>
            </div>
            {quotedDays && (
              <p className="text-xs" data-quoted-days={quotedDays}>
                ⏱️ Quoted to the customer: <b>{daysText(quotedDays)}</b>
              </p>
            )}
            {job.preferredNote && <p className="whitespace-pre-line rounded bg-bg px-2 py-1 text-xs">&ldquo;{job.preferredNote}&rdquo;</p>}
            {outsideHours(plan, job) && <p className="rounded border border-amber-500/50 bg-amber-500/10 px-2 py-1 text-xs" data-outside-hours>⚠️ The plan has the crew on site {plan!.hours}, outside the hours they asked for. Change the task times below.</p>}
            {job.scheduleReply && <p className="rounded border border-bad/50 bg-bad/10 px-2 py-1 text-xs" data-wishes-reply><b className="text-bad">They asked for a change to the last schedule:</b> &ldquo;{job.scheduleReply}&rdquo;</p>}
            <div className="flex flex-wrap items-center gap-2">
              {job.preferredStart && job.preferredStart !== window.from && (
                <ActionForm action={startOnPreferred.bind(null, b.slug, job.id)} submit={`📅 Start the plan on ${fmtYmd(job.preferredStart, { weekday: "short", month: "short", day: "numeric" })}`} pendingText="Moving the plan…">{null}</ActionForm>
              )}
              {job.preferredStart && job.preferredStart === window.from && <span className="text-xs text-good" data-on-preferred>✓ The plan starts on their date</span>}
              <details className="text-xs">
                <summary className="cursor-pointer text-accent">{hasPrefs(job) ? "Change" : "Enter what they told you"}</summary>
                <ActionForm action={saveJobPrefs.bind(null, b.slug, job.id)} submit="Save" className="mt-2 flex flex-wrap items-end gap-2" closeDetails>
                  <label className="field">Start<input type="date" name="preferredStart" className="input" defaultValue={job.preferredStart ?? ""} /></label>
                  <label className="field">Days<select name="preferredDays" className="input" defaultValue={job.preferredDays ?? ""}><option value="">—</option>{DAY_CHOICES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
                  <label className="field">From<select name="preferredFrom" className="input" defaultValue={job.preferredFrom ?? ""}><option value="">Any time</option>{PREF_HOURS.map((t) => <option key={t} value={t}>{hm12(t)}</option>)}</select></label>
                  <label className="field">To<select name="preferredTo" className="input" defaultValue={job.preferredTo ?? ""}><option value="">Any time</option>{PREF_HOURS.map((t) => <option key={t} value={t}>{hm12(t)}</option>)}</select></label>
                  <label className="field min-w-64 flex-1">Note<input name="preferredNote" className="input" defaultValue={job.preferredNote ?? ""} maxLength={500} /></label>
                </ActionForm>
              </details>
            </div>
          </div>
          <JobWindowForm slug={b.slug} jobId={job.id} start={window.from} end={window.to} workHours={job.workHours} quoteHours={needed?.fromQuote ? needed.hours : null} />
          <ChecklistTable jobId={job.id} list={list} staff={staff} jobCrew={jobCrew} workCrew={workCrew} planning />
          <div className="space-y-2" id="timeline" data-generated-timeline={gaps.filled ? "shown" : "waiting"}>
            <div className="text-sm font-semibold">📅 Timeline</div>
            {gaps.filled
              ? <PlanGantt workCrew={workCrew} list={list} staff={staff} today={today} from={window.from} to={window.to} />
              : <p className="rounded-lg border border-dashed border-line p-4 text-center text-sm text-muted">The timeline is generated here once every task in the list has its dates and crew{gaps.total ? ` (${gaps.missing.length} of ${gaps.total} to go)` : ""}.</p>}
          </div>
          <QuoteChecks checks={checks} fitJobId={job.id} />
          {job.checklistApprovedAt && approval}
        </section>
      )}

      {job.status === "scheduled" && job.checklistApprovedAt && job.scheduleConfirmedAt && scheduleBox}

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
        {!planning && <><QuoteChecks checks={checks} fitJobId={job.id} />{job.checklistApprovedAt && approval}</>}
        {review.stage !== "ready" && review.stage !== "checked" && reviewBox}
        {!planning && <JobWindowForm slug={b.slug} jobId={job.id} start={window.from} end={window.to} workHours={job.workHours} quoteHours={needed?.fromQuote ? needed.hours : null} />}
        {!planning && <PlanGantt workCrew={workCrew} list={list} staff={staff} today={today} from={window.from} to={window.to} />}
        <JobChecklist planning={planning} locked={!job.checklistApprovedAt} hours={needed ? { needed: needed.hours, booked, editHref: "#crew", fromQuote: needed.fromQuote } : null} perPerson={perPerson} jobCrew={jobCrew} workCrew={workCrew} jobId={job.id} list={list} canEdit people={people} staff={staff} replies={replies} slug={b.slug} tz={tz} reviewer={canApprove(user, job)} />
      </section>

      <MaterialsList jobId={job.id} list={materials} canEdit={canPlan(user, job)} canTick canAsk me={user.id} money={money} quoted={costing.estimate?.quotedMaterials ?? null} who={pickers} when={(d) => d.toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} />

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

      {/* Rarely needed: closing out a job the customer cancelled sits at the very bottom. */}
      {closeFig && !job.closeout && <JobCloseout slug={b.slug} job={job} f={closeFig} tz={businessTz(b)} invoiceNumber={closeInv} />}
      {user.role === "owner" && (
        <details className="card text-sm" data-delete-job-open>
          <summary className="cursor-pointer text-muted">🗑 Delete this job…</summary>
          <div className="mt-3 space-y-2">
            {paidSoFar > 0 ? (
              <p className="text-muted" data-delete-blocked>{moneyExact(paidSoFar)} in payments is recorded on this job, so it can&apos;t be deleted. If the customer cancelled, close it out instead (above).</p>
            ) : (
              <>
                <p className="text-muted">For test jobs and duplicates. Deletes the job with its plan, crew bookings (the crew is told they&apos;re cancelled), bills, the quotes made for it, photos and chat. The customer and their request stay. This can&apos;t be undone.</p>
                <ActionForm action={deleteJob.bind(null, b.slug, job.id, "page")} submit="Delete this job" pendingText="Deleting…" className="space-y-2" buttonClassName="btn border-bad/60 bg-bad/10 text-bad" confirm={deleteJobConfirm(job)}>
                  {job.leadId ? <DeleteRequestBox /> : null}
                </ActionForm>
              </>
            )}
          </div>
        </details>
      )}
    </div>
  );
}

