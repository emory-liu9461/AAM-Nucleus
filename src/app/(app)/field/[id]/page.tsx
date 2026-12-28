import { toggleItem } from "@/app/checklist-actions";
import { QuoteMedia } from "@/components/QuoteMedia";
import { mediaList } from "@/lib/lead-media";
import { fieldRunningLate } from "@/app/field-actions";
import Link from "next/link";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { canPlan, fieldWork, greetName, managersOf, myStaffIds } from "@/lib/field";
import { canApprove, canCheck, canConfirm, confirmsBoth, reviewState } from "@/lib/job-review";
import { JobReview } from "@/components/JobReview";
import { bookedCrewHours, hm12, jobCrewIds, jobWindow, planGaps, planOrder, workCrewIds, workHoursNeeded } from "@/lib/checklist";
import { crewHoursByPerson, crewReplies } from "@/lib/checklist-bookings";
import { JobWindowForm } from "@/components/JobWindowForm";
import { syncActualCost } from "@/lib/job-costing";
import { JobCostCard } from "@/components/JobCostCard";
import { checklistFor } from "@/lib/checklist";
import { isDone } from "@/lib/job-paid";
import { JobChecklist } from "@/components/JobChecklist";
import { BeforePhotos } from "@/components/BeforePhotos";
import { ChecklistApproval } from "@/components/ChecklistApproval";
import { QuoteChecks } from "@/components/QuoteChecks";
import { jobQuoteChecks } from "@/lib/quote-check";
import { MaterialsList } from "@/components/MaterialsList";
import { materialsFor } from "@/lib/materials";
import { PlanGantt } from "@/components/PlanGantt";
import { BLOCK_KINDS, localDay } from "@/lib/calendar";
import { markThreadRead, threadMessages } from "@/lib/team-chat";
import { crewFor } from "@/lib/staff";
import { businessTz, fmtYmd, whenLabel } from "@/lib/calendar";
import { fmtDateTime, label } from "@/lib/format";
import { prettyPhone } from "@/lib/twilio";
import { can, isCrew } from "@/lib/session";
import { ActionForm } from "@/components/ActionForm";
import { JobWalkBox } from "@/components/JobWalkBox";
import { JobScopeBox } from "@/components/JobScopeBox";
import { walkthrough } from "@/lib/job-scope";
import { walkStatus } from "@/lib/job-walk";
import { ContactCheckNote } from "@/components/ContactCheckNote";
import { confirmContact } from "@/app/contact-check-actions";
import { workflowSettings } from "@/lib/workflow";
import { ProgressForm } from "@/components/ProgressForm";
import { TeamThread } from "@/components/TeamThread";
import { TeamChatForm } from "@/components/TeamChatForm";
import { ThreadSeen } from "@/components/ThreadSeen";
import { AiPreviews } from "@/components/AiPreviews";
import { ChangeOrders } from "@/components/ChangeOrders";
import { canSendChangeOrders, changeOrdersForJob } from "@/lib/change-orders";
import { visualsFor } from "@/lib/visuals";
import { fieldCall, fieldMessageCustomer, fieldOnTheWay, respondToDay, voiceNote } from "@/app/field-actions";
import { VoiceNote } from "@/components/VoiceNote";
import { SmsBox } from "@/components/SmsBox";

export const metadata = { title: "Job · Field app" };

const CH: Record<string, string> = { sms: "Text", whatsapp: "WhatsApp", messenger: "Facebook", instagram: "Instagram", email: "Email" };

export default async function FieldJob({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const w = await fieldWork(id);
  const { business: b, contact: c, job, lead, user, viewer } = w;
  const tz = businessTz(b);
  const name = job?.name ?? lead?.title ?? "Job";
  const number = job?.number ?? lead?.number ?? null;
  const address = job?.address ?? ([c.address, c.city].filter(Boolean).join(", ") || null);

  const visits = await db
    .select()
    .from(schema.scheduleEvents)
    .where(or(...[job ? eq(schema.scheduleEvents.jobId, job.id) : undefined, lead ? eq(schema.scheduleEvents.leadId, lead.id) : undefined].filter(Boolean)))
    .orderBy(schema.scheduleEvents.startsAt);
  const crew = await crewFor(visits.map((v) => v.id));
  const upcoming = visits.filter((v) => v.endsAt >= new Date(Date.now() - 12 * 3600e3));
  // Grouped by day (a multi-day booking under its first day), so the crew answer once per day.
  const scheduleDays = [...upcoming.reduce((m, v) => m.set(localDay(v.startsAt, tz), [...(m.get(localDay(v.startsAt, tz)) ?? []), v]), new Map<string, typeof upcoming>())];
  const myCards = await myStaffIds(user, [b]);
  /** The same task at the same time for several people is one card with all of them on it. */
  const sameTasks = (evs: typeof upcoming) => {
    const out = new Map<string, { v: (typeof upcoming)[number]; team: NonNullable<ReturnType<typeof crew.get>>; by: Set<string> }>();
    for (const v of evs) {
      const k = [v.type, v.startsAt.getTime(), v.endsAt.getTime(), v.title ?? "", v.notes ?? ""].join("|");
      const g = out.get(k) ?? { v, team: [], by: new Set<string>() };
      for (const r of crew.get(v.id) ?? []) if (!g.team.some((t) => t.staffId === r.staffId)) g.team.push(r);
      if (v.createdById) g.by.add(v.createdById);
      out.set(k, g);
    }
    return [...out.values()].map((g) => ({ ...g, team: [...g.team].sort((a, z) => a.name.localeCompare(z.name)) }));
  };
  const assigners = [...new Set(upcoming.map((v) => v.createdById).filter((x): x is string => Boolean(x)))];
  const assignedBy = new Map((assigners.length ? await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(inArray(schema.users.id, assigners)) : []).map((u) => [u.id, u.name]));

  // Messages with the customer about this job (or, with no request to file them under, recent ones).
  const inbox = await db
    .select()
    .from(schema.inboxMessages)
    .where(and(eq(schema.inboxMessages.businessId, b.id), eq(schema.inboxMessages.contactId, c.id), lead ? eq(schema.inboxMessages.leadId, lead.id) : sql`${schema.inboxMessages.createdAt} > now() - interval '30 days'`))
    .orderBy(desc(schema.inboxMessages.createdAt))
    .limit(30);
  const senders = new Map((await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(inArray(schema.users.id, [...new Set(inbox.map((m) => m.sentById).filter((x): x is string => Boolean(x)))].concat("00000000-0000-0000-0000-000000000000")))).map((u) => [u.id, u.name]));
  // Has the customer written since our last reply and since I last looked? Then mark it seen.
  const custKey = lead ? `cust:${lead.id}` : null;
  const [seen] = custKey ? await db.select().from(schema.teamReads).where(and(eq(schema.teamReads.userId, user.id), eq(schema.teamReads.thread, custKey))) : [];
  const lastIn = inbox.find((m) => m.direction === "in");
  const lastOut = inbox.find((m) => m.direction === "out");
  const customerWaiting = Boolean(lastIn && lastIn.createdAt > (lastOut?.createdAt ?? new Date(0)));
  const unseen = Boolean(lastIn && customerWaiting && lastIn.createdAt > (seen?.readAt ?? new Date(0)));
  if (custKey) await markThreadRead(user.id, custKey);
  // The phone on my crew card, for calls from the main line.
  const [me] = await db.select({ phone: schema.staffMembers.phone }).from(schema.staffMembers).where(and(eq(schema.staffMembers.businessId, b.id), sql`lower(${schema.staffMembers.email}) = ${user.email.toLowerCase()}`));
  const updates = job ? await db.select().from(schema.jobUpdates).where(eq(schema.jobUpdates.jobId, job.id)).orderBy(desc(schema.jobUpdates.createdAt)).limit(10) : [];
  const photos = updates.length ? await db.select({ id: schema.jobPhotos.id, updateId: schema.jobPhotos.updateId }).from(schema.jobPhotos).where(inArray(schema.jobPhotos.updateId, updates.map((u) => u.id))) : [];

  const visuals = await visualsFor({ leadId: lead?.id, jobId: job?.id });
  const media = await mediaList(lead?.id);
  const team = await threadMessages(b.id, { jobId: lead ? null : job?.id ?? null, leadId: lead?.id ?? null });
  const [read] = await db.select().from(schema.teamReads).where(and(eq(schema.teamReads.userId, user.id), eq(schema.teamReads.thread, w.thread)));
  const last = team.at(-1);
  const stale = Boolean(last && last.userId !== user.id && last.createdAt > (read?.readAt ?? user.createdAt));
  await markThreadRead(user.id, w.thread);

  // Before there's a job: walking it with the customer, for the quote.
  const walk = lead && !job ? await walkStatus(lead.id, businessTz(b)) : null;
  // The office's instructions and the crew checklist (jobs only).
  const checklist = job ? await checklistFor(job) : [];
  const materials = job ? await materialsFor(job) : [];
  const pickerIds = [...new Set(materials.flatMap((m) => [m.pickedById, m.requestedById]).filter((x): x is string => Boolean(x)))];
  const pickers = new Map((pickerIds.length ? await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(inArray(schema.users.id, pickerIds)) : []).map((u) => [u.id, u.name]));
  const beforeIds = job ? (await db.select({ id: schema.jobPhotos.id }).from(schema.jobPhotos).where(and(eq(schema.jobPhotos.jobId, job.id), eq(schema.jobPhotos.kind, "before"))).orderBy(schema.jobPhotos.createdAt)).map((r) => r.id) : [];
  const jobCrew = job ? await jobCrewIds(job.id, checklist) : [];
  const workCrew = job ? await workCrewIds(job.id) : [];
  // The plan checked against the quote, for whoever approves it here.
  const fieldChecks = job && !job.checklistApprovedAt && !viewer && canPlan(user, job) && planGaps(checklist, workCrew).filled ? await jobQuoteChecks(b, job, checklist) : [];
  const crewList = job ? await db.select({ id: schema.staffMembers.id, name: schema.staffMembers.name, color: schema.staffMembers.color }).from(schema.staffMembers).where(and(eq(schema.staffMembers.businessId, b.id), eq(schema.staffMembers.active, true))) : [];
  const tickers = [...new Set([...checklist.flatMap((i) => [i.doneById, i.returnedById]), job?.reviewedById, job?.confirmedById].filter((x): x is string => Boolean(x)))];
  const managerNames = job ? (await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(inArray(schema.users.id, [...managersOf(job), "00000000-0000-0000-0000-000000000000"]))).map((u) => u.name) : [];
  const tickedBy = new Map((tickers.length ? await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(inArray(schema.users.id, tickers)) : []).map((u) => [u.id, u.name]));
  const meIds = job ? myCards : [];
  // A crew member who manages this job runs its plan from here (the office uses the job's plan page).
  const managing = Boolean(job && isCrew(user) && canPlan(user, job));
  // Owners, managers and the job's own managers see each day's checklist and who ticked what off.
  const overseeing = Boolean(job && (isCrew(user) ? canPlan(user, job) : user.role === "owner" || user.role === "manager"));
  const tasksOn = (d: string) =>
    planOrder(checklist).filter((i) => (i.startDate && i.startDate <= d && (i.dueDate ?? i.startDate) >= d) || (i.doneAt && localDay(i.doneAt, tz) === d));
  const doneTime = (t: Date) => t.toLocaleString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }) + (localDay(t, tz) === localDay(new Date(), tz) ? "" : ` ${fmtYmd(localDay(t, tz), { month: "short", day: "numeric" })}`);
  const needed = job ? await workHoursNeeded(job) : null;
  const booked = job && needed ? await bookedCrewHours(b, job.id) : 0;
  const perPerson = job ? await crewHoursByPerson(job.id, tz) : new Map<string, number>();
  const replies = job ? await crewReplies(job.id, tz) : undefined;
  const window = job ? jobWindow(job, checklist, localDay(new Date(), tz)) : null;
  const costing = job ? await syncActualCost(job, tz) : null;
  const costBy = [...new Set((costing?.costs ?? []).map((x) => x.createdById).filter((x): x is string => Boolean(x)))];
  const costNames = new Map((costBy.length ? await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(inArray(schema.users.id, costBy)) : []).map((u) => [u.id, u.name]));

  // Crew who don't run the job get a simple screen: today's tasks first, everything else folded away.
  const simple = Boolean(job && isCrew(user) && !managing);
  const today = localDay(new Date(), tz);
  const doesIt = (i: (typeof checklist)[number]) => (i.assigneeIds.length ? i.assigneeIds : jobCrew.filter((x) => !i.excludedIds.includes(x))).some((x) => meIds.includes(x));
  const ordered = planOrder(checklist);
  const datedToday = ordered.filter((i) => doesIt(i) && i.startDate && i.startDate <= today && (i.dueDate ?? i.startDate) >= today);
  const myToday = (datedToday.length ? datedToday : ordered.filter((i) => doesIt(i) && !i.doneAt).slice(0, 8)).slice(0, 8).sort((a, z) => (a.startTime ?? "99").localeCompare(z.startTime ?? "99"));
  const myOpen = ordered.filter((i) => doesIt(i) && !i.doneAt).length;
  const myDone = ordered.filter((i) => doesIt(i) && i.doneAt).length;
  const workingToday = scheduleDays.some(([d]) => d === today);
  const maps = address ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}` : null;
  const replyVia: [string, string][] = [...(c.phone ? [["sms", "Text"] as [string, string]] : []), ...(c.email ? [["email", "Email"] as [string, string]] : [])];

  const review = job ? reviewState(job, checklist) : null;
  const reviewBox = job && review ? (
    <JobReview jobId={job.id} {...review} me={{ check: !viewer && canCheck(user, job), confirm: !viewer && canConfirm(user), both: !viewer && confirmsBoth(user, job) }} managers={managerNames}
      reviewed={{ by: job.reviewedById ? tickedBy.get(job.reviewedById) ?? null : null, note: job.reviewNote, when: job.reviewedAt ? job.reviewedAt.toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null }}
      confirmed={{ by: job.confirmedById ? tickedBy.get(job.confirmedById) ?? null : null, note: job.confirmNote, when: job.confirmedAt ? job.confirmedAt.toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null }} />
  ) : null;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div>
        <Link href="/field" className="text-sm text-muted hover:text-ink">← My jobs</Link>
        <h1 className="mt-1 text-xl font-semibold">
          {number && <span className="mr-2 rounded bg-panel px-1.5 align-middle font-mono text-sm font-semibold">{number}</span>}
          {name}
        </h1>
        <p className="flex items-center gap-1.5 text-sm text-muted">
          <span className="h-2 w-2 rounded-full" style={{ background: b.color }} />
          {b.name} · {job ? `Job · ${label(job.status)}` : `Request · ${label(lead!.stage)}`}
        </p>
      </div>

      {simple && job && (
        <section className="card space-y-3 border-accent/50 text-sm" id="today" data-crew-today>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="card-title mb-0">{workingToday ? "Today" : "Your next tasks"}</div>
            <span className="text-xs text-muted">{myDone} done · {myOpen} to go</span>
          </div>
          {!job.checklistApprovedAt && <p className="text-xs text-muted">The office is still finishing the plan. Your tasks show here once it&apos;s approved.</p>}
          {job.checklistApprovedAt && myToday.length === 0 && <p className="text-muted">Nothing on your list. 🎉 Check the team chat if you&apos;re not sure what&apos;s next.</p>}
          {(() => {
            const open = myToday.filter((i) => !i.doneAt);
            const done = myToday.filter((i) => i.doneAt);
            const nowHm = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
            // Now: the open task whose time covers this minute, else the first open one.
            const current = open.find((i) => i.startTime && i.startTime <= nowHm && (!i.endTime || nowHm < i.endTime)) ?? open[0];
            const rest = open.filter((i) => i !== current);
            const row = (i: (typeof myToday)[number], now = false) => (
              <li key={i.id} className={`rounded-xl border p-3 ${now ? "border-2 border-accent bg-accent/5" : i.doneAt ? "border-line bg-bg/60" : "border-line"}`} data-today-item={now ? "now" : i.doneAt ? "done" : "open"}>
                <div className="flex items-center gap-3">
                  {job.checklistApprovedAt && !viewer && !(i.steps.length && !i.doneAt) ? (
                    <form action={toggleItem.bind(null, job.id, i.id)}>
                      <button className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border-2 text-xl font-bold ${i.doneAt ? "border-good bg-good text-white" : "border-line bg-panel hover:border-good"}`} aria-label={i.doneAt ? `Mark "${i.label}" not done` : `Mark "${i.label}" done`}>{i.doneAt ? "✓" : ""}</button>
                    </form>
                  ) : (
                    <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border-2 text-xl ${i.doneAt ? "border-good bg-good text-white" : "border-dashed border-line text-muted"}`}>{i.doneAt ? "✓" : i.steps.length ? "☰" : ""}</span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className={`${now ? "text-lg font-semibold" : "font-medium"} ${i.doneAt ? "text-muted line-through" : ""}`}>{i.label}</div>
                    <div className="text-xs text-muted">
                      {i.startTime ? `${hm12(i.startTime)}${i.endTime ? `–${hm12(i.endTime)}` : ""}` : i.startDate && i.startDate !== today ? fmtYmd(i.startDate, { weekday: "short", month: "short", day: "numeric" }) : "Any time"}
                      {i.returnedAt && !i.doneAt && <span className="text-bad"> · sent back: {i.returnedNote}</span>}
                      {i.steps.length > 0 && !i.doneAt && <> · <a className="text-accent underline" href="#checklist">{i.steps.length} steps to tick</a></>}
                    </div>
                  </div>
                </div>
                {i.detail && (
                  <details className="mt-2 text-xs">
                    <summary className="cursor-pointer text-accent">Details</summary>
                    <p className="mt-1 whitespace-pre-wrap">{i.detail}</p>
                  </details>
                )}
              </li>
            );
            return (
              <>
                {current && (
                  <div data-crew-now>
                    <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-accent">Now</div>
                    <ul>{row(current, true)}</ul>
                  </div>
                )}
                {rest.length > 0 && (
                  <div data-crew-next>
                    <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Then ({rest.length})</div>
                    <ul className="space-y-2">{rest.map((i) => row(i))}</ul>
                  </div>
                )}
                {done.length > 0 && (
                  <details data-crew-done>
                    <summary className="cursor-pointer text-xs text-muted">Done ({done.length})</summary>
                    <ul className="mt-2 space-y-2">{done.map((i) => row(i))}</ul>
                  </details>
                )}
              </>
            );
          })()}
          <div className="flex flex-wrap gap-2 border-t border-line pt-3">
            <a className="btn-ghost" href="#checklist">📷 Sign off with a photo</a>
          </div>
          {c.phone && !viewer && (
            <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
            <ActionForm action={fieldOnTheWay.bind(null, id)} submit="🚗 I'm on my way" pendingText="Sending…" className="flex flex-wrap items-end gap-2">
              <label className="field w-32">Arriving in (min)<input className="input" type="number" name="eta" min={1} max={300} placeholder="20" /></label>
            </ActionForm>
            <ActionForm action={fieldRunningLate.bind(null, id)} submit="⏰ Running late" pendingText="Sending…" buttonClassName="btn-ghost" className="flex flex-wrap items-end gap-2">
              <label className="field w-32">How late<select className="input" name="late" defaultValue="30"><option value="15">15 min</option><option value="30">30 min</option><option value="45">45 min</option><option value="60">1 hour</option><option value="120">2 hours</option></select></label>
            </ActionForm>
            </div>
          )}
        </section>
      )}

      <section className="card space-y-2 text-sm">
        <div className="font-semibold">{[c.firstName, c.lastName].filter(Boolean).join(" ") || "Customer"}</div>
        {address && <div>📍 {address}</div>}
        {c.phone && <div>📞 {prettyPhone(c.phone)}</div>}
        {job?.customerNotes && (
          <div className="rounded-lg bg-accent/10 p-2.5 text-sm" data-customer-notes>
            <div className="text-xs font-semibold uppercase text-muted">From the customer</div>
            <p className="whitespace-pre-line">{job.customerNotes}</p>
          </div>
        )}
        <div className="flex flex-wrap gap-2 pt-1">
          {maps && <a className="btn" href={maps} target="_blank" rel="noreferrer">Directions</a>}
          {c.phone && <a className="btn-ghost" href="#customer">Text</a>}
          <a className="btn-ghost" href="#team">Team chat</a>
        </div>
        {c.phone && (
          <details className="border-t border-line pt-2">
            <summary className="cursor-pointer font-medium text-accent">📞 Call from the main line</summary>
            <ActionForm action={fieldCall.bind(null, id)} submit="Call now" pendingText="Calling…" className="mt-2 flex flex-wrap items-end gap-2">
              <label className="field min-w-0 flex-1">Ring my phone<input className="input" name="yourPhone" type="tel" defaultValue={me?.phone ? prettyPhone(me.phone) : ""} placeholder="Your cell" required /></label>
            </ActionForm>
            <p className="mt-1 text-xs text-muted">
              Your phone rings first, then the customer sees {b.name}&apos;s number, and the call is logged.{" "}
              <a className="underline" href={`tel:${c.phone}`}>Call from my own phone instead</a> (not logged).
            </p>
          </details>
        )}
      </section>

      {managing && job && (
        <section className="card space-y-1 border-accent/50 bg-accent/5 text-sm" id="manage">
          <div className="card-title mb-0">📋 You manage this job</div>
          <p className="text-xs text-muted">Keep the checklist up to date: it&apos;s the crew&apos;s instructions and schedule. An item with a time and crew books those people.</p>
        </section>
      )}

      {(review?.stage === "ready" || review?.stage === "checked") && <section className="card" id="review">{reviewBox}</section>}

      {customerWaiting && (
        <a href="#customer" className={`card block border-accent/50 text-sm ${unseen ? "bg-accent/10" : ""}`}>
          <span className="font-semibold">💬 {[c.firstName, c.lastName].filter(Boolean).join(" ") && greetName(c) !== "there" ? c.firstName : "The customer"} replied</span> and is waiting for an answer:{" "}
          <span className="italic">&ldquo;{lastIn!.body.slice(0, 140)}&rdquo;</span>
        </a>
      )}

      {lead && !job && <ContactCheckNote check={lead.contactCheck} confirm={confirmContact.bind(null, b.slug, lead.id, true)} compact />}
      {walk && lead && <section className="card">{<JobWalkBox id={lead.id} status={walk} tz={businessTz(b)} canSkip={!isCrew(user)} compact />}</section>}
      {walk && lead && <section className="card" id="describe"><JobScopeBox id={lead.id} scope={lead.scope ?? null} walk={walkthrough(b)} tz={businessTz(b)} startOpen /></section>}

      <section className="card space-y-2 text-sm">
        <div className="card-title mb-0">Schedule</div>
        {upcoming.length === 0 && <p className="text-muted">Nothing scheduled.</p>}
        {scheduleDays.map(([d, evs]) => {
          const mineThatDay = evs.flatMap((v) => (crew.get(v.id) ?? []).filter((r) => myCards.includes(r.staffId)));
          const answer = mineThatDay.length ? (mineThatDay.every((r) => r.response === "yes") ? "yes" : mineThatDay.some((r) => r.response === "no") ? "no" : null) : undefined;
          return (
            <div key={d} className="space-y-1.5" data-day={d}>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="text-xs font-semibold uppercase tracking-wide text-muted">{fmtYmd(d, { weekday: "long", month: "short", day: "numeric" })}</div>
                {answer === "yes" && <span className="rounded-full bg-good/15 px-2 py-0.5 text-xs font-medium text-good">✓ You confirmed</span>}
                {answer === "no" && <span className="rounded-full bg-bad/15 px-2 py-0.5 text-xs font-medium text-bad">✗ You can&apos;t make it</span>}
              </div>
              {sameTasks(evs).map(({ v, team, by }) => (
                <div key={v.id} className="rounded-lg border border-line p-2.5" data-task={team.length}>
                  <div className="font-medium">{v.type === "site_visit" ? "Site visit" : v.type === "job_work" ? "Job work" : BLOCK_KINDS[v.type as keyof typeof BLOCK_KINDS] ?? label(v.type)} · {whenLabel(v, tz)}{v.type !== "site_visit" && v.type !== "job_work" && v.title ? ` · ${v.title}` : ""}</div>
                  <div className="text-xs text-muted">
                    Team:{" "}
                    {team.length === 0 && "nobody assigned"}
                    {team.map((r, k) => (
                      <span key={r.staffId}>
                        {k > 0 && ", "}
                        {r.name}{r.role ? ` (${r.role})` : ""}
                        {r.response === "yes" && <span className="text-good" title="Confirmed"> ✓</span>}
                        {r.response === "no" && <span className="text-bad" title={r.responseNote ?? "Can't make it"}> ✗ can&apos;t make it{r.responseNote ? `: ${r.responseNote}` : ""}</span>}
                      </span>
                    ))}
                    {[...by].some((u) => assignedBy.get(u)) ? ` · assigned by ${[...by].map((u) => assignedBy.get(u)).filter(Boolean).join(", ")}` : ""}
                  </div>
                  {v.notes && <p className="mt-1 whitespace-pre-wrap text-xs">{v.notes}</p>}
                </div>
              ))}
              {overseeing && tasksOn(d).length > 0 && (() => {
                const ts = tasksOn(d);
                const n = ts.filter((i) => i.doneAt).length;
                return (
                  <details className="rounded-lg border border-line bg-bg/40 p-2.5" data-day-tasks={d} open={n > 0}>
                    <summary className="cursor-pointer text-xs font-semibold">
                      ✅ Checklist for this day · <span data-day-done>{n} of {ts.length} checked off</span>
                    </summary>
                    <ul className="mt-1.5 space-y-1 text-xs">
                      {ts.map((i) => (
                        <li key={i.id} className="flex items-start gap-1.5" data-day-task={i.doneAt ? "done" : "open"}>
                          <span className={i.doneAt ? "text-good" : "text-muted"}>{i.doneAt ? "✓" : "○"}</span>
                          <span className="min-w-0">
                            <span className={i.doneAt ? "" : "text-muted"}>{i.label}</span>
                            {i.doneAt ? (
                              <span className="text-good"> · {i.doneById ? tickedBy.get(i.doneById) ?? "someone" : "someone"}, {doneTime(i.doneAt)}</span>
                            ) : i.startTime ? <span className="text-muted"> · due {hm12(i.endTime ?? i.startTime)}</span> : null}
                            {i.returnedAt && !i.doneAt && <span className="text-bad"> · sent back</span>}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </details>
                );
              })()}
              {answer !== undefined && !viewer && (
                <div className="flex flex-wrap items-start gap-2">
                  {answer !== "yes" && (
                    <ActionForm action={respondToDay.bind(null, id, d, "yes")} submit="👍 I'll be there" pendingText="Sending…" className="flex items-center gap-2">
                      {null}
                    </ActionForm>
                  )}
                  {answer !== "no" && (
                    <details className="min-w-0 flex-1">
                      <summary className="btn-ghost inline-block cursor-pointer">Can&apos;t make it</summary>
                      <ActionForm action={respondToDay.bind(null, id, d, "no")} submit="Tell the office" pendingText="Sending…" className="mt-2 space-y-2">
                        <input className="input w-full" name="note" maxLength={300} required placeholder="Why? e.g. Sick, truck in the shop" aria-label="Why you can't make it" />
                      </ActionForm>
                    </details>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {lead?.notes && (
          <div>
            <div className="text-xs font-semibold uppercase text-muted">What the customer asked for</div>
            <p className="whitespace-pre-wrap">{lead.notes}</p>
          </div>
        )}
        {c.phone && !simple && (
          <div className="flex flex-wrap items-end gap-x-4 gap-y-2 border-t border-line pt-3">
          <ActionForm action={fieldOnTheWay.bind(null, id)} submit="I'm on my way" pendingText="Sending…" className="flex flex-wrap items-end gap-2">
            <label className="field w-36">Arriving in (min)<input className="input" type="number" name="eta" min={1} max={300} placeholder="20" /></label>
          </ActionForm>
          <ActionForm action={fieldRunningLate.bind(null, id)} submit="⏰ Running late" pendingText="Sending…" buttonClassName="btn-ghost" className="flex flex-wrap items-end gap-2">
            <label className="field w-32">How late<select className="input" name="late" defaultValue="30"><option value="15">15 min</option><option value="30">30 min</option><option value="45">45 min</option><option value="60">1 hour</option><option value="120">2 hours</option></select></label>
          </ActionForm>
          </div>
        )}
      </section>

      {/* Only before the work starts: once anything on the checklist is checked off, it stops asking. */}
      {job && !isDone(job.status) && !viewer && !checklist.some((i) => i.doneAt) && <BeforePhotos slug={b.slug} jobId={job.id} ids={beforeIds} />}

      {job && (
        <section className="card min-w-0 space-y-3 text-sm" id="checklist">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="card-title mb-0">📋 Instructions &amp; checklist</div>
              <p className="text-xs text-muted">{simple ? "The full list for the job. " : ""}Do these in order. Tick each one when it&apos;s done, or sign it off with a photo and the time you finished. Your items are highlighted. The chart shows the same items.</p>
            </div>
            {!isCrew(user) && <Link className="shrink-0 text-xs text-accent hover:underline" href={`/b/${b.slug}/jobs/${job.id}`}>Edit the plan →</Link>}
          </div>
          <QuoteChecks checks={fieldChecks} />
          <ChecklistApproval jobId={job.id} approvedAt={job.checklistApprovedAt} approvedBy={null} canApprove={!viewer && canPlan(user, job)} canUndo={job.status === "scheduled" && !checklist.some((i) => i.doneAt)} fmt={(d) => d.toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} differences={fieldChecks.filter((c) => !c.ok).length} notReady={(() => { const g = planGaps(checklist, workCrew); return g.filled ? null : `Fill in dates and crew for every task first (${g.missing.length} to go), then approve.`; })()} />
          {review?.stage !== "ready" && review?.stage !== "checked" && reviewBox}
          {managing && window && <JobWindowForm slug={b.slug} jobId={job.id} start={window.from} end={window.to} workHours={job.workHours} quoteHours={needed?.fromQuote ? needed.hours : null} />}
          {!simple && checklist.some((i) => i.startDate) && <PlanGantt workCrew={workCrew} list={checklist} staff={crewList} today={localDay(new Date(), tz)} from={window?.from} to={window?.to} />}
          <JobChecklist locked={!job.checklistApprovedAt} perPerson={perPerson} hours={needed ? { needed: needed.hours, booked, editHref: managing ? "#crew" : undefined } : null} jobCrew={jobCrew} workCrew={workCrew} jobId={job.id} list={checklist} canEdit={managing} people={tickedBy} staff={crewList} meStaffIds={meIds} replies={replies} slug={b.slug} tz={tz} reviewer={!viewer && canApprove(user, job)} />
        </section>
      )}

      <FoldFor simple={simple} label="More: materials, receipts, progress photos, change orders">
      {job && <MaterialsList jobId={job.id} list={materials} canEdit={!viewer && canPlan(user, job)} canTick={!viewer} canAsk={!viewer} me={viewer ? null : user.id} money={can(user, "view_financials")} quoted={costing?.estimate?.quotedMaterials ?? null} who={pickers} when={(d) => d.toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} />}

      {job && costing && (
        <section className="card min-w-0 space-y-2 text-sm" id="costs">
          <div>
            <div className="card-title mb-0">🧾 Receipts &amp; invoices</div>
            <p className="text-xs text-muted">Picked up materials or paid for something on this job? Photograph the receipt and add it, so the office can track the job&apos;s costs.</p>
          </div>
          <JobCostCard slug={b.slug} jobId={job.id} c={costing} money={false} meId={user.id} manage={canPlan(user, job)} names={costNames} today={localDay(new Date(), tz)} />
        </section>
      )}

      {job && (
        <section className="card space-y-3 text-sm">
          <div className="card-title mb-0">Progress and photos</div>
          <ProgressForm slug={b.slug} jobId={job.id} quiet={workflowSettings(b).quiet} />
          {updates.length > 0 && (
            <ul className="space-y-2 border-t border-line pt-3">
              {updates.map((u) => (
                <li key={u.id}>
                  <div className="text-xs text-muted">{label(u.kind)} · {fmtDateTime(u.createdAt)}</div>
                  {(u.note || u.message) && <p className="whitespace-pre-wrap">{u.note ?? u.message}</p>}
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {photos.filter((p) => p.updateId === u.id).map((p) => (
                      <a key={p.id} href={`/p/${job.portalToken}/photo/${p.id}`} target="_blank" rel="noreferrer">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`/p/${job.portalToken}/photo/${p.id}`} alt="Progress photo" className="h-20 w-20 rounded-md object-cover" loading="lazy" />
                      </a>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {job && (
        <section className="card space-y-2 text-sm" id="change-orders">
          <div>
            <div className="card-title mb-0">Change orders</div>
            <p className="text-xs text-muted">The customer asked for something extra (or less)? Add it here so the price is updated and they approve it.</p>
          </div>
          <ChangeOrders jobId={job.id} list={await changeOrdersForJob(job.id)} canSend={canSendChangeOrders(user)} meId={user.id} b={b} c={c} />
        </section>
      )}

      {lead && !job && (
        <section className="card space-y-2 text-sm" id="quote-media">
          <div>
            <div className="card-title mb-0">Photos and video for the quote</div>
            <p className="text-xs text-muted">Snap the home and record a short hello: what you found and what you&apos;d do. They show on the customer&apos;s quote.</p>
          </div>
          <QuoteMedia work={lead.id} media={media} />
        </section>
      )}

      <section className="card space-y-2 text-sm" id="ai-preview">
        <div>
          <div className="card-title mb-0">AI preview for the quote</div>
          <p className="text-xs text-muted">Photograph the home and describe the work. AI shows it finished, so the customer can picture it on their quote.</p>
        </div>
        <AiPreviews work={id} trade={b.trade} visuals={visuals} />
      </section>

      </FoldFor>

      {job && <VoiceNote save={voiceNote.bind(null, id)} send={fieldMessageCustomer.bind(null, id)} via={replyVia[0]?.[0] ?? null} />}
      <section className="card flex flex-col p-0 text-sm" id="customer">
        <div className="border-b border-line p-3">
          <div className="card-title mb-0">Customer messages</div>
          <p className="text-xs text-muted">Sent from {b.name}&apos;s main line. Everything is logged under this job, and the office sees it too.</p>
        </div>
        <div className="max-h-72 space-y-2 overflow-y-auto bg-bg p-3">
          {inbox.length === 0 && <p className="text-center text-xs text-muted">No messages about this job yet.</p>}
          {[...inbox].reverse().map((m) => (
            <div key={m.id} className={`flex flex-col ${m.direction === "out" ? "items-end" : "items-start"}`}>
              <div className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-1.5 ${m.direction === "out" ? "bg-accent text-white" : "border border-line bg-panel"}`}>{m.body}</div>
              <span className="mt-0.5 text-[11px] text-muted">{CH[m.channel] ?? m.channel} · {m.direction === "in" ? "Customer" : m.author === "assistant" ? "AI assistant" : (m.sentById && senders.get(m.sentById)) || "Team"} · {fmtDateTime(m.createdAt)}</span>
            </div>
          ))}
        </div>
        {replyVia.length ? (
          <ActionForm action={fieldMessageCustomer.bind(null, id)} submit="Send" pendingText="Sending…" className="space-y-2 border-t border-line p-3" resetOnSuccess>
            {replyVia.length > 1 && (
              <div className="flex gap-3">
                {replyVia.map(([v, l], k) => <label key={v} className="flex items-center gap-1.5"><input type="radio" name="via" value={v} defaultChecked={k === 0} />{l}</label>)}
              </div>
            )}
            {replyVia.length === 1 && <input type="hidden" name="via" value={replyVia[0][0]} />}
            <SmsBox name="body" required rows={2} className="input" placeholder={`e.g. Hi ${greetName(c)}, we'll be finishing the trim tomorrow morning.`} when={{ radioName: "via", values: ["sms"] }} />
          </ActionForm>
        ) : (
          <p className="border-t border-line p-3 text-xs text-muted">No phone or email on file for this customer.</p>
        )}
      </section>

      <section className="card flex flex-col p-0 text-sm" id="team">
        <div className="flex items-center justify-between border-b border-line p-3">
          <div>
            <div className="card-title mb-0">Team chat</div>
            <p className="text-xs text-muted">Internal: the crew on this job and the office. The customer never sees it.</p>
          </div>
          <Link className="text-xs text-accent hover:underline" href={`/chat?t=${w.thread}`}>Open in Team chat →</Link>
        </div>
        <TeamThread messages={team} me={user.id} empty="No messages yet. Ask the office a question or share a photo." />
        <ThreadSeen stale={stale} />
        <TeamChatForm thread={w.thread} placeholder={isCrew(user) ? "Message the office…" : "Message the crew…"} />
      </section>
    </div>
  );
}

/** On the crew's simple screen, the extra sections sit behind one tap; everyone else sees them open. */
function FoldFor({ simple, label, children }: { simple: boolean; label: string; children: React.ReactNode }) {
  if (!simple) return <>{children}</>;
  return (
    <details className="space-y-4" data-crew-more>
      <summary className="card cursor-pointer text-sm font-medium text-accent">{label}</summary>
      <div className="mt-4 space-y-4">{children}</div>
    </details>
  );
}
