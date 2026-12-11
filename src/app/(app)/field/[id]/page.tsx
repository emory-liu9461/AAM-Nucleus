import Link from "next/link";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { canPlan, fieldWork, greetName, myStaffIds } from "@/lib/field";
import { bookedCrewHours, hoursGrid, jobCrewIds, plannerDay, workHoursNeeded } from "@/lib/checklist";
import { JobWindowForm } from "@/components/JobWindowForm";
import { HoursGrid } from "@/components/HoursGrid";
import { CrewDayPlanner } from "@/components/CrewDayPlanner";
import { usualTravel } from "@/lib/travel";
import { checklistFor } from "@/lib/checklist";
import { JobChecklist } from "@/components/JobChecklist";
import { PlanGantt } from "@/components/PlanGantt";
import { BLOCK_KINDS, localDay } from "@/lib/calendar";
import { markThreadRead, threadMessages } from "@/lib/team-chat";
import { crewFor } from "@/lib/staff";
import { businessTz, whenLabel } from "@/lib/calendar";
import { fmtDateTime, label } from "@/lib/format";
import { prettyPhone } from "@/lib/twilio";
import { isCrew } from "@/lib/session";
import { ActionForm } from "@/components/ActionForm";
import { ProgressForm } from "@/components/ProgressForm";
import { TeamThread } from "@/components/TeamThread";
import { TeamChatForm } from "@/components/TeamChatForm";
import { ThreadSeen } from "@/components/ThreadSeen";
import { AiPreviews } from "@/components/AiPreviews";
import { ChangeOrders } from "@/components/ChangeOrders";
import { canSendChangeOrders, changeOrdersForJob } from "@/lib/change-orders";
import { visualsFor } from "@/lib/visuals";
import { fieldCall, fieldMessageCustomer, fieldOnTheWay } from "@/app/field-actions";
import { SmsBox } from "@/components/SmsBox";

export const metadata = { title: "Job · Field app" };

const CH: Record<string, string> = { sms: "Text", whatsapp: "WhatsApp", messenger: "Facebook", instagram: "Instagram", email: "Email" };

export default async function FieldJob({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ day?: string; more?: string }> }) {
  const { id } = await params;
  const { day: dayParam, more } = await searchParams;
  const w = await fieldWork(id);
  const { business: b, contact: c, job, lead, user } = w;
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
  const team = await threadMessages(b.id, { jobId: lead ? null : job?.id ?? null, leadId: lead?.id ?? null });
  const [read] = await db.select().from(schema.teamReads).where(and(eq(schema.teamReads.userId, user.id), eq(schema.teamReads.thread, w.thread)));
  const last = team.at(-1);
  const stale = Boolean(last && last.userId !== user.id && last.createdAt > (read?.readAt ?? user.createdAt));
  await markThreadRead(user.id, w.thread);

  // The office's instructions and the crew checklist (jobs only).
  const checklist = job ? await checklistFor(job) : [];
  const jobCrew = job ? await jobCrewIds(job.id, checklist) : [];
  const crewList = job ? await db.select({ id: schema.staffMembers.id, name: schema.staffMembers.name }).from(schema.staffMembers).where(eq(schema.staffMembers.businessId, b.id)) : [];
  const tickers = [...new Set(checklist.map((i) => i.doneById).filter((x): x is string => Boolean(x)))];
  const tickedBy = new Map((tickers.length ? await db.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(inArray(schema.users.id, tickers)) : []).map((u) => [u.id, u.name]));
  const meIds = job ? await myStaffIds(user, [b]) : [];
  // A crew member who manages this job runs its plan from here (the office uses the job's plan page).
  const managing = Boolean(job && isCrew(user) && canPlan(user, job));
  const plan = managing && job ? await plannerDay(b, job, dayParam) : null;
  const extra = Math.min(30, Math.max(0, Number(more) || 0));
  const hours = managing && job ? await hoursGrid(b, job, checklist, extra) : null;
  const needed = job ? await workHoursNeeded(job) : null;
  const booked = job && needed ? await bookedCrewHours(b, job.id) : 0;
  const window = hours && job ? { from: job.startDate ?? hours.days[0], to: job.endDate ?? hours.days[hours.days.length - 1] } : null;

  const maps = address ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}` : null;
  const replyVia: [string, string][] = [...(c.phone ? [["sms", "Text"] as [string, string]] : []), ...(c.email ? [["email", "Email"] as [string, string]] : [])];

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

      <section className="card space-y-2 text-sm">
        <div className="font-semibold">{[c.firstName, c.lastName].filter(Boolean).join(" ") || "Customer"}</div>
        {address && <div>📍 {address}</div>}
        {c.phone && <div>📞 {prettyPhone(c.phone)}</div>}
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
          <p className="text-xs text-muted">Book the crew&apos;s hours and keep the checklist up to date: it&apos;s the crew&apos;s instructions, with a time and a person for each item.</p>
        </section>
      )}

      {customerWaiting && (
        <a href="#customer" className={`card block border-accent/50 text-sm ${unseen ? "bg-accent/10" : ""}`}>
          <span className="font-semibold">💬 {[c.firstName, c.lastName].filter(Boolean).join(" ") && greetName(c) !== "there" ? c.firstName : "The customer"} replied</span> and is waiting for an answer:{" "}
          <span className="italic">&ldquo;{lastIn!.body.slice(0, 140)}&rdquo;</span>
        </a>
      )}

      <section className="card space-y-2 text-sm">
        <div className="card-title mb-0">Schedule</div>
        {upcoming.length === 0 && <p className="text-muted">Nothing scheduled.</p>}
        {upcoming.map((v) => (
          <div key={v.id} className="rounded-lg border border-line p-2.5">
            <div className="font-medium">{v.type === "site_visit" ? "Site visit" : v.type === "job_work" ? "Job work" : BLOCK_KINDS[v.type as keyof typeof BLOCK_KINDS] ?? label(v.type)} · {whenLabel(v, tz)}{v.type !== "site_visit" && v.type !== "job_work" && v.title ? ` · ${v.title}` : ""}</div>
            <div className="text-xs text-muted">Team: {(crew.get(v.id) ?? []).map((r) => `${r.name}${r.role ? ` (${r.role})` : ""}`).join(", ") || "nobody assigned"}{v.createdById && assignedBy.get(v.createdById) ? ` · assigned by ${assignedBy.get(v.createdById)}` : ""}</div>
            {v.notes && <p className="mt-1 whitespace-pre-wrap text-xs">{v.notes}</p>}
          </div>
        ))}
        {lead?.notes && (
          <div>
            <div className="text-xs font-semibold uppercase text-muted">What the customer asked for</div>
            <p className="whitespace-pre-wrap">{lead.notes}</p>
          </div>
        )}
        {c.phone && (
          <ActionForm action={fieldOnTheWay.bind(null, id)} submit="I'm on my way" pendingText="Sending…" className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
            <label className="field w-36">Arriving in (min)<input className="input" type="number" name="eta" min={1} max={300} placeholder="20" /></label>
          </ActionForm>
        )}
      </section>

      {job && (
        <section className="card min-w-0 space-y-3 text-sm" id="checklist">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="card-title mb-0">📋 Instructions &amp; checklist</div>
              <p className="text-xs text-muted">Do these in order and tick each one as it&apos;s done. Your items are highlighted. The chart shows the same items.</p>
            </div>
            {!isCrew(user) && <Link className="shrink-0 text-xs text-accent hover:underline" href={`/b/${b.slug}/jobs/${job.id}`}>Edit the plan →</Link>}
          </div>
          {checklist.some((i) => i.startDate) && <PlanGantt list={checklist} staff={crewList} today={localDay(new Date(), tz)} from={hours?.days[0] ?? job.startDate} to={hours?.days[hours.days.length - 1] ?? job.endDate} />}
          <JobChecklist hours={needed ? { needed: needed.hours, booked, editHref: managing ? "#hours" : undefined } : null} jobCrew={jobCrew} jobId={job.id} list={checklist} canEdit={managing} people={tickedBy} staff={crewList} meStaffIds={meIds} />
        </section>
      )}

      {hours && plan && job && (
        <section className="card space-y-3 text-sm" id="hours">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="card-title mb-0">Crew hours</div>
              <p className="text-xs text-muted">Each person&apos;s hours on site per day, in 30-minute steps.</p>
            </div>
            <a className="btn-ghost shrink-0 text-xs" href={`?more=${extra + 7}#hours`}>+ 7 days</a>
          </div>
          <JobWindowForm slug={b.slug} jobId={job.id} start={window!.from} end={window!.to} workHours={job.workHours} quoteHours={needed?.fromQuote ? needed.hours : null} />
          <HoursGrid slug={b.slug} jobId={job.id} days={hours.days} staff={plan.staff} cells={hours.cells} today={localDay(new Date(), tz)} needed={needed} window={window!} />
        </section>
      )}

      {plan && job && (
        <section className="card space-y-3 text-sm" id="planner">
          <div className="card-title mb-0">Crew schedule</div>
          <CrewDayPlanner slug={b.slug} jobId={job.id} day={plan.day} staff={plan.staff} blocks={plan.blocks} tasks={checklist.filter((i) => !i.doneAt).map((i) => ({ id: i.id, label: i.label }))} planDays={plan.planDays} usual={await usualTravel(b.id, job.id)} />
        </section>
      )}

      {job && (
        <section className="card space-y-3 text-sm">
          <div className="card-title mb-0">Progress and photos</div>
          <ProgressForm slug={b.slug} jobId={job.id} />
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

      <section className="card space-y-2 text-sm" id="ai-preview">
        <div>
          <div className="card-title mb-0">AI preview for the quote</div>
          <p className="text-xs text-muted">Photograph the home and describe the work. AI shows it finished, so the customer can picture it on their quote.</p>
        </div>
        <AiPreviews work={id} trade={b.trade} visuals={visuals} />
      </section>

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
