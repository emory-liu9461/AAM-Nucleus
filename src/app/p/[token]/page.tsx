import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, notInArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { CREW_ONLY_TYPES, businessTz, fmtTime, fmtYmd, localDay, occurrences } from "@/lib/calendar";
import type { ScheduleEvent } from "@/db/schema";
import { crewFor } from "@/lib/staff";
import { jobPrepGuide, workflowSettings } from "@/lib/workflow";
import { guaranteeDays, guaranteeWithin, logoFor, logoUrl } from "@/lib/site-defaults";
import { moneyExact, fmtDue } from "@/lib/format";
import { reviewSettings } from "@/lib/reviews";
import { greetingName, jobLabel } from "@/lib/names";
import { isDone, invoicePaidSql } from "@/lib/job-paid";
import { planSummary, prefsText } from "@/lib/schedule-confirm";
import { customerAskScheduleChange, customerConfirmSchedule } from "@/app/schedule-actions";
import { customerAskVisitChange, customerBookAgain, customerSaveNotes } from "@/app/portal-actions";

/*
 * The customer's private project page (/p/<token>), linked from every workflow message:
 * how to get ready, when the crew is coming, the job's progress live (the crew's checklist ticks,
 * updates with photos and schedule changes; sign-off photos stay with the team), invoices and the review link. With quiet updates (the default),
 * this page is how the customer follows the job, instead of a text for every step.
 */

export const metadata: Metadata = { title: "Your project", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const { jobs, contacts, businesses, jobUpdates, jobPhotos, scheduleEvents, reviewRequests } = schema;
const STAGES = ["Booked", "Scheduled", "In progress", "Final check", "Completed"];
// Customer-facing checklist sections: the work itself. Prep and materials only count toward progress.
const SHOWN = ["Scope", "Finish", "Work"];
const UPDATE_TITLES: Record<string, string> = { progress: "Update from the crew", scheduled: "Schedule update", visit_cancelled: "Visit cancelled" };

/** A schedule message as it reads on this page: no greeting, no link back to this page. */
function onPage(message: string | null) {
  const t = (message ?? "")
    .replace(/\s*(Details and prep checklist:|Questions\?.*?)?\s*(https?:\/\/[^\s/]+)?\/p\/[a-f0-9]{32}\S*\s*$/, "")
    .replace(/^(Schedule change: )?Hi [^,]+, /, "$1");
  return t.replace(/^(Schedule change: )?([a-z])/, (_, pre: string | undefined, c: string) => (pre ?? "") + c.toUpperCase());
}

type Slot = { from: string; until: string; to: string; crew: { name: string; role: string | null }[] };
type VisitDayT = { day: string; slots: Slot[] };

/** Upcoming work by day; on each day, people on the same hours share one line. */
function groupVisits(events: ScheduleEvent[], crews: Map<string, { name: string; role: string | null }[]>, tz: string, now: Date, windowMin: number): VisitDayT[] {
  const days = new Map<string, Map<string, Slot>>();
  for (const e of events)
    for (const o of occurrences(e, tz)) {
      if (o.end <= now) continue;
      const key = `${o.start.getTime()}-${o.end.getTime()}`;
      const slots = days.get(o.day) ?? new Map<string, Slot>();
      const slot = slots.get(key) ?? { from: fmtTime(o.start, tz), until: fmtTime(new Date(o.start.getTime() + windowMin * 60000), tz), to: fmtTime(o.end, tz), crew: [] };
      for (const c of crews.get(e.id) ?? []) {
        const first = c.name.split(" ")[0];
        if (!slot.crew.some((x) => x.name === first)) slot.crew.push({ name: first, role: c.role });
      }
      slots.set(key, slot);
      days.set(o.day, slots);
    }
  return [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, slots]) => ({ day, slots: [...slots.entries()].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })).map(([, v]) => ({ ...v, crew: v.crew.sort((x, y) => x.name.localeCompare(y.name)) })) }));
}

const joinAnd = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
/** "Dakota and Joseph (Painters)", or "Dakota (Painter) and Sam (Helper)". */
function crewLine(crew: Slot["crew"]) {
  const roles = [...new Set(crew.map((c) => c.role ?? ""))];
  if (roles.length === 1) {
    const r = roles[0];
    return `${joinAnd(crew.map((c) => c.name))}${r ? ` (${crew.length > 1 && !/s$/i.test(r) ? `${r}s` : r})` : ""}`;
  }
  return joinAnd(crew.map((c) => (c.role ? `${c.name} (${c.role})` : c.name)));
}

function VisitDay({ d, color, today }: { d: VisitDayT; color: string; today: string }) {
  return (
    <div className="rounded-lg border border-line p-3" style={{ borderLeft: `4px solid ${color}` }} data-visit-day={d.day}>
      <div className="font-medium">{fmtYmd(d.day, { weekday: "short", month: "short", day: "numeric" })}{d.day === today && <span className="ml-2 rounded bg-surface px-1.5 text-xs">Today</span>}</div>
      {d.slots.map((s, i) => (
        <div key={i} className={i ? "mt-2 border-t border-line pt-2" : ""}>
          <div className="text-sm">Crew arrives between {s.from} and {s.until}, and works until about {s.to}.</div>
          {s.crew.length > 0 && <div className="mt-0.5 text-sm text-muted" data-crew>Your crew: {crewLine(s.crew)}</div>}
        </div>
      ))}
    </div>
  );
}

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ asked?: string; saved?: string; booked?: string; error?: string }> }) {
  const [{ token }, flash] = await Promise.all([params, searchParams]);
  if (!/^[a-f0-9]{32}$/.test(token)) notFound();
  const [row] = await db
    .select({ job: jobs, contact: contacts, b: businesses })
    .from(jobs)
    .innerJoin(contacts, eq(contacts.id, jobs.contactId))
    .innerJoin(businesses, eq(businesses.id, jobs.businessId))
    .where(eq(jobs.portalToken, token));
  if (!row || row.job.status === "cancelled") notFound();
  const { job, contact, b } = row;
  const tz = businessTz(b);
  const w = workflowSettings(b);
  const [prepLead] = job.leadId ? await db.select({ title: schema.leads.title, scope: schema.leads.scope, notes: schema.leads.notes }).from(schema.leads).where(eq(schema.leads.id, job.leadId)) : [];
  const prep = jobPrepGuide(b, job, prepLead).rules;

  const guarantee = guaranteeDays(b);
  const [events, updates, photos, [review], bills, checklist] = await Promise.all([
    db.select().from(scheduleEvents).where(and(eq(scheduleEvents.jobId, job.id), notInArray(scheduleEvents.type, [...CREW_ONLY_TYPES]))).orderBy(asc(scheduleEvents.startsAt)),
    db.select().from(jobUpdates).where(eq(jobUpdates.jobId, job.id)).orderBy(desc(jobUpdates.createdAt)),
    db.select({ id: jobPhotos.id, updateId: jobPhotos.updateId, width: jobPhotos.width, height: jobPhotos.height }).from(jobPhotos).where(eq(jobPhotos.jobId, job.id)).orderBy(asc(jobPhotos.createdAt)),
    db.select({ token: reviewRequests.token }).from(reviewRequests).where(eq(reviewRequests.jobId, job.id)),
    db
      .select({ number: schema.invoices.number, amount: schema.invoices.amount, status: schema.invoices.status, dueAt: schema.invoices.dueAt, payToken: schema.invoices.payToken, paid: invoicePaidSql })
      .from(schema.invoices)
      .where(and(eq(schema.invoices.jobId, job.id), sql`${schema.invoices.status} <> 'void'`))
      .orderBy(asc(schema.invoices.issuedAt)),
    db
      .select({ id: schema.jobChecklistItems.id, section: schema.jobChecklistItems.section, label: schema.jobChecklistItems.label, doneAt: schema.jobChecklistItems.doneAt, position: schema.jobChecklistItems.position, startDate: schema.jobChecklistItems.startDate, dueDate: schema.jobChecklistItems.dueDate, startTime: schema.jobChecklistItems.startTime, endTime: schema.jobChecklistItems.endTime })
      .from(schema.jobChecklistItems)
      .where(and(eq(schema.jobChecklistItems.jobId, job.id), sql`${schema.jobChecklistItems.position} >= 0`))
      .orderBy(asc(schema.jobChecklistItems.position)),
  ]);
  const crews = await crewFor(events.map((e) => e.id));
  // The planned schedule waiting for the customer's OK (nothing is "scheduled" until they confirm).
  const proposed = planSummary(checklist);
  const now = new Date();
  const upcoming = events.filter((e) => e.endsAt > now);
  const started = events.some((e) => e.startsAt <= now);
  const itemsDone = checklist.filter((i) => i.doneAt).length;
  const allDone = checklist.length > 0 && itemsDone === checklist.length;
  // The completed card's bill: everything still owing, or the last bill once it's all paid.
  const owingBills = bills.filter((i) => i.amount > Number(i.paid));
  const leftToPay = owingBills.reduce((sum, i) => sum + i.amount - Number(i.paid), 0);
  const stage = isDone(job.status) ? 4 : allDone || job.reviewedAt ? 3 : job.status === "in_progress" || started || itemsDone > 0 ? 2 : events.length && (job.scheduleConfirmedAt || job.status !== "scheduled") ? 1 : 0;
  const pct = checklist.length ? Math.round((itemsDone / checklist.length) * 100) : 0;
  const shown = checklist.filter((i) => SHOWN.includes(i.section));
  // Updates: progress posts (with their photos) and schedule changes, texted or not (quiet updates put them here instead).
  const progress = updates.filter((u) => (u.kind === "progress" && (u.note || photos.some((p) => p.updateId === u.id))) || ((u.kind === "scheduled" || u.kind === "visit_cancelled") && u.message));
  const lastChange = [...checklist.map((i) => i.doneAt), ...progress.map((u) => u.createdAt)].filter((d): d is Date => Boolean(d)).sort((a, b) => b.getTime() - a.getTime())[0];
  const stamp = (d: Date) => d.toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const reviewHref = review ? `/r/${review.token}` : reviewSettings(b).sites[0]?.url || null;
  const logo = logoFor(b);
  const today = localDay(now, tz);
  // One entry per day: everyone on the same hours together ("Dakota and Joseph"), not a card per person.
  const visitDays = groupVisits(upcoming, crews, tz, now, w.arrivalWindowMinutes);
  // The customer's notes for the crew, back into the form's boxes ("Pets: a friendly dog").
  const noteOf = (l: string) => (job.customerNotes ?? "").split("\n").find((x) => x.startsWith(`${l}: `))?.slice(l.length + 2) ?? "";
  const changeAsked = job.visitChange && job.visitChangeAt && now.getTime() - job.visitChangeAt.getTime() < 14 * 864e5 ? job.visitChange : null;

  return (
    <div className="min-h-screen bg-surface">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-3">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl(b)!} alt={b.name} className="h-10 w-auto max-w-[60%] object-contain object-left" />
          ) : (
            <span className="text-lg font-bold">{b.name}</span>
          )}
          {b.phone && <a href={`tel:${b.phone.replace(/[^\d+]/g, "")}`} className="btn shrink-0 text-sm" style={{ background: b.color }}>Call us</a>}
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-4 px-4 py-6">
        <div>
          <p className="text-sm text-muted">Hi {greetingName(contact)}, here&apos;s your project</p>
          <h1 className="text-2xl font-bold">{jobLabel(job.name, b.trade)}</h1>
          {job.address && <p className="text-sm text-muted">{job.address}</p>}
          {lastChange && <p className="mt-1 text-xs text-muted" data-last-update>Last update {stamp(lastChange)}. This page updates as the crew works, so check back anytime.</p>}
        </div>

        <ol className="grid grid-cols-5 gap-1.5" aria-label="Project status" data-stage={STAGES[stage]}>
          {STAGES.map((s, i) => (
            <li key={s} aria-current={i === stage ? "step" : undefined}>
              <span className="block h-1.5 rounded-full" style={{ background: i <= stage ? b.color : "var(--color-line, #e5e7eb)" }} />
              <span className={`mt-1 block text-xs ${i === stage ? "font-semibold" : "text-muted"}`}>{s}</span>
            </li>
          ))}
        </ol>

        {isDone(job.status) ? (
          <section className="card space-y-2">
            <h2 className="font-semibold">Your project is complete 🎉</h2>
            <p className="text-sm">Thank you for choosing {b.name}.{guarantee ? ` Our guarantee: if anything isn't right, tell us within ${guaranteeWithin(guarantee)} of finishing and we'll come back and make it right.` : " If anything isn't right, just call or reply to our message and we'll make it right."}</p>
            {bills.length > 0 && (
              <div className="rounded-lg border border-line p-3 text-sm" data-portal-final-invoice={leftToPay > 0 ? "owing" : "paid"}>
                {leftToPay > 0 ? (
                  <>
                    <div className="font-medium">Your invoice{owingBills.length > 1 ? "s" : ""}: {moneyExact(leftToPay)} to pay{owingBills.length === 1 && owingBills[0].dueAt ? `, due ${fmtDue(owingBills[0].dueAt)}` : ""}</div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {owingBills.map((i) => (
                        <a key={i.payToken} href={`/pay/${i.payToken}`} className="btn py-1.5 text-sm" style={{ background: b.color }} data-portal-invoice-link>View and pay invoice {i.number}</a>
                      ))}
                    </div>
                  </>
                ) : (
                  <div>Invoice <a href={`/pay/${bills.at(-1)!.payToken}`} className="font-medium underline" data-portal-invoice-link>{bills.at(-1)!.number}</a> is paid in full ✓ Thank you!</div>
                )}
              </div>
            )}
            {reviewHref && <a href={reviewHref} className="btn inline-block" style={{ background: b.color }}>Leave us a review</a>}
          </section>

        ) : job.status === "scheduled" && !job.scheduleConfirmedAt ? (
          <section className="card space-y-3" id="schedule-confirm" data-schedule-confirm={job.scheduleSentAt ? (job.scheduleReply ? "asked" : "sent") : "planning"}>
            <h2 className="font-semibold">Your schedule</h2>
            {!job.scheduleSentAt || !proposed ? (
              <p className="text-sm text-muted">We&apos;re planning your project{prefsText(job) ? ` around what you asked for (${prefsText(job)})` : ""}. We&apos;ll send you the dates and hours to confirm before anything is booked.</p>
            ) : (
              <>
                <div className="rounded-lg border border-line p-3">
                  <div className="text-lg font-semibold" data-proposed>{proposed.dates}</div>
                  <div className="text-sm text-muted">{proposed.days} day{proposed.days === 1 ? "" : "s"}{proposed.hours ? `, ${proposed.hours} each day` : ""}</div>
                </div>
                {job.scheduleReply ? (
                  <p className="text-sm" data-asked>Thanks, we got your request: &ldquo;{job.scheduleReply}&rdquo;. We&apos;ll send you an updated schedule.</p>
                ) : (
                  <>
                    <form action={customerConfirmSchedule.bind(null, token)}>
                      <button className="btn w-full py-3 text-base" style={{ background: b.color }} data-confirm-schedule>✓ These dates work for me</button>
                    </form>
                    <details className="text-sm">
                      <summary className="cursor-pointer text-center text-muted">Need a change?</summary>
                      <form action={customerAskScheduleChange.bind(null, token)} className="mt-2 space-y-2">
                        <textarea name="reply" rows={2} required maxLength={1000} className="input w-full" placeholder="e.g. Could you start a week later? Or finish by 3 PM on weekdays." />
                        <button className="btn-ghost w-full" data-ask-change>Ask for a change</button>
                      </form>
                    </details>
                  </>
                )}
              </>
            )}
          </section>
        ) : (
          <section className="card space-y-3" id="visits">
            <h2 className="font-semibold">When we&apos;ll be there</h2>
            {upcoming.length === 0 ? (
              <p className="text-sm text-muted">We&apos;ll let you know as soon as your project is on the schedule.</p>
            ) : (
              <div className="space-y-3">
                {visitDays.slice(0, 7).map((d) => <VisitDay key={d.day} d={d} color={b.color} today={today} />)}
                {visitDays.length > 7 && (
                  <details className="space-y-3">
                    <summary className="cursor-pointer text-sm font-medium" style={{ color: b.color }}>{visitDays.length - 7} more day{visitDays.length - 7 === 1 ? "" : "s"}</summary>
                    <div className="mt-3 space-y-3">
                      {visitDays.slice(7).map((d) => <VisitDay key={d.day} d={d} color={b.color} today={today} />)}
                    </div>
                  </details>
                )}
              </div>
            )}
            {upcoming.length > 0 && (changeAsked ? (
              <p className="rounded-lg bg-surface p-3 text-sm" data-visit-change="asked">{flash.asked ? "Thanks! " : ""}We got your request to change the time: &ldquo;{changeAsked}&rdquo;. We&apos;ll call or text you to confirm a new time.</p>
            ) : (
              <details className="text-sm" data-visit-change="ask">
                <summary className="cursor-pointer text-muted">Need a different time?</summary>
                <form action={customerAskVisitChange.bind(null, token)} className="mt-2 space-y-2">
                  <textarea name="ask" rows={2} required maxLength={1000} className="input w-full" placeholder="e.g. Thursday doesn't work any more. Friday morning or next Monday would be great." />
                  <button className="btn-ghost w-full">Ask for a new time</button>
                </form>
              </details>
            ))}
          </section>
        )}

        {isDone(job.status) && (
          <section className="card space-y-2" id="again" data-book-again={flash.booked ? "sent" : "ask"}>
            <h2 className="font-semibold">Need anything else?</h2>
            {flash.booked ? (
              <p className="text-sm">Thanks, we got it! We&apos;ll be in touch shortly to set it up.</p>
            ) : (
              <>
                <p className="text-sm text-muted">Tell us what you need and we&apos;ll get back to you. No forms: we already have your details.</p>
                {flash.error && <p className="text-sm text-bad">{flash.error}</p>}
                <form action={customerBookAgain.bind(null, token)} className="space-y-2">
                  <textarea name="what" rows={2} required maxLength={2000} className="input w-full" placeholder="e.g. Same again for the upstairs bedrooms in the spring" />
                  <button className="btn w-full" style={{ background: b.color }}>Send request</button>
                </form>
              </>
            )}
          </section>
        )}

        {!isDone(job.status) && (
          <section className="card space-y-2" id="notes" data-customer-notes={job.customerNotes ? "set" : "empty"}>
            <h2 className="font-semibold">Notes for the crew</h2>
            <p className="text-sm text-muted">Anything that helps on the day. Only {b.name}&apos;s team sees this.</p>
            {flash.saved && <p className="text-sm font-medium" style={{ color: b.color }}>✓ Saved. The crew will see it.</p>}
            <form action={customerSaveNotes.bind(null, token)} className="grid gap-2 text-sm sm:grid-cols-2">
              <label className="field">Getting in<input className="input" name="access" maxLength={500} defaultValue={noteOf("Getting in")} placeholder="Gate code, side door, key in lockbox…" /></label>
              <label className="field">Pets<input className="input" name="pets" maxLength={500} defaultValue={noteOf("Pets")} placeholder="e.g. Friendly dog, kept inside" /></label>
              <label className="field">Parking<input className="input" name="parking" maxLength={500} defaultValue={noteOf("Parking")} placeholder="e.g. Driveway is free, street after 6" /></label>
              <label className="field">Anything else<input className="input" name="other" maxLength={500} defaultValue={noteOf("Also")} placeholder="e.g. Baby naps 1–3, please keep it quiet" /></label>
              <button className="btn-ghost sm:col-span-2">Save notes</button>
            </form>
          </section>
        )}

        {!isDone(job.status) && prep.length > 0 && (
          <section className="card space-y-2">
            <h2 className="font-semibold">Before we arrive</h2>
            <p className="text-sm text-muted">A few things that help the work go quickly and safely:</p>
            <ul className="space-y-2">
              {prep.map((r, i) => (
                <li key={i} className="flex gap-2 text-sm"><span className="mt-0.5 h-4 w-4 shrink-0 rounded border-2" style={{ borderColor: b.color }} aria-hidden /> {r}</li>
              ))}
            </ul>
          </section>
        )}

        {checklist.length > 0 && (
          <section className="card space-y-3" data-progress={pct}>
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-semibold">Work progress</h2>
              <span className="text-sm font-semibold">{pct}%</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Work progress">
              <div className="h-full rounded-full" style={{ width: `${pct}%`, background: b.color }} />
            </div>
            <p className="text-sm text-muted">
              {itemsDone} of {checklist.length} steps done
              {isDone(job.status) ? "." : allDone ? ". The crew has finished: we're doing a final check of the work." : itemsDone ? ", including prep and clean-up." : ". The crew ticks off each step as they go."}
            </p>
            {shown.length > 0 && (
              <ul className="space-y-2">
                {shown.map((i) => (
                  <li key={i.id} className="text-sm" data-item={i.doneAt ? "done" : "open"}>
                    <div className="flex items-start gap-2">
                      <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded text-[10px] font-bold text-white" style={{ background: i.doneAt ? b.color : "transparent", border: i.doneAt ? "none" : "2px solid var(--color-line, #e5e7eb)" }} aria-hidden>{i.doneAt ? "✓" : ""}</span>
                      <span className={`min-w-0 flex-1 ${i.doneAt ? "" : "text-muted"}`}>{i.label}{i.doneAt && <span className="ml-1 text-xs text-muted">· done {i.doneAt.toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric" })}</span>}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section className="card space-y-4" id="updates">
          <h2 className="font-semibold">Updates</h2>
          {progress.length === 0 && <p className="text-sm text-muted">Updates, photos and any schedule changes from the crew will appear here.</p>}
          {progress.map((u) => {
            const pics = photos.filter((p) => p.updateId === u.id);
            return (
              <article key={u.id} className="space-y-2 border-b border-line pb-4 last:border-0 last:pb-0" data-update={u.kind}>
                <div className="text-xs text-muted"><span className="font-medium text-ink">{UPDATE_TITLES[u.kind] ?? "Update"}</span> · {stamp(u.createdAt)}</div>
                {u.kind === "progress" ? u.note && <p className="whitespace-pre-line text-sm">{u.note}</p> : <p className="whitespace-pre-line text-sm">{onPage(u.message)}</p>}
                {pics.length > 0 && (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {pics.map((p) => (
                      <a key={p.id} href={`/p/${token}/photo/${p.id}`} target="_blank" rel="noreferrer">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`/p/${token}/photo/${p.id}`} alt="Progress photo" loading="lazy" width={p.width ?? undefined} height={p.height ?? undefined} className="aspect-square w-full rounded-lg object-cover" />
                      </a>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </section>

        {bills.length > 0 && (
          <section className="card space-y-2">
            <h2 className="font-semibold">Invoices</h2>
            <ul className="divide-y divide-line text-sm">
              {bills.map((i) => {
                const due = i.amount - Number(i.paid);
                return (
                  <li key={i.payToken} className="flex items-center justify-between gap-3 py-2">
                    <span>{i.number} · {moneyExact(i.amount)}</span>
                    {due > 0 ? (
                      <a href={`/pay/${i.payToken}`} className="btn py-1.5 text-sm" style={{ background: b.color }}>Pay {moneyExact(due)}</a>
                    ) : (
                      <span className="font-medium text-good">Paid ✓</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <section className="card space-y-1 text-sm">
          <h2 className="font-semibold">Questions?</h2>
          <p className="text-muted">Contact {b.name}{b.phone ? "" : " by email"}.</p>
          <div className="flex flex-wrap gap-2 pt-1">
            {b.phone && <a className="btn-ghost" href={`tel:${b.phone.replace(/[^\d+]/g, "")}`}>Call {b.phone}</a>}
            {b.phone && <a className="btn-ghost" href={`sms:${b.phone.replace(/[^\d+]/g, "")}`}>Text us</a>}
            {b.email && <a className="btn-ghost" href={`mailto:${b.email}`}>Email</a>}
          </div>
        </section>
        <p className="text-center text-xs text-muted">This page is private to you. Please don&apos;t share the link.</p>
      </main>
    </div>
  );
}
