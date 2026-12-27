import { managedBy } from "@/lib/field";
import Link from "next/link";
import { requireSession, isCrew } from "@/lib/session";
import { fieldVisits, myStaffIds, type Visit } from "@/lib/field";
import { customerWaiting } from "@/lib/field-alerts";
import { addDays, atLocal, businessTz, fmtDay, fmtTime, fmtYmd, localDay, localTime, BLOCK_KINDS } from "@/lib/calendar";
import { label } from "@/lib/format";
import { prettyPhone } from "@/lib/twilio";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { hm12, myTasksOn, progressFor } from "@/lib/checklist";
import { tasksForVisits, visitKey } from "@/lib/block-tasks";
import { BlockTasks } from "@/components/BlockTasks";
import type { ChecklistItem } from "@/db/schema";
import { fieldWalks, type FieldWalk } from "@/lib/field-walks";
import { checkBadge } from "@/lib/contact-check";

export const metadata = { title: "Field app" };

/** The field app's home: today's and upcoming site visits and job work. */
export default async function FieldHome({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const s = await requireSession();
  const crew = isCrew(s.user);
  const linked = (await myStaffIds(s.user, s.businesses)).length > 0;
  // An owner previewing the Crew role isn't on any crew, so they see every crew's work.
  const view = crew ? (s.viewer && !s.previewPerson ? "all" : "mine") : ((await searchParams).view ?? (linked ? "mine" : "all"));
  const tz = s.businesses[0] ? businessTz(s.businesses[0]) : "America/Toronto";
  const today = localDay(new Date(), tz);
  const from = atLocal(today, "00:00", tz);
  const to = atLocal(addDays(today, 15), "00:00", tz);
  // Crew (and the owner previewing the crew role) only see work someone is assigned to.
  const visits = (await fieldVisits(s, { mine: view === "mine", from, to })).filter((v) => !crew || v.crew.length > 0);
  const waiting = await customerWaiting(s.user, s.businesses);
  const todays = visits.filter((v) => v.day === today);
  const later = visits.filter((v) => v.day > today);
  // Jobs this person runs (schedule, timing, checklist).
  const managed = s.businesses.length
    ? await db
        .select({ id: schema.jobs.id, name: schema.jobs.name, number: schema.jobs.number, status: schema.jobs.status, startDate: schema.jobs.startDate, businessId: schema.jobs.businessId })
        .from(schema.jobs)
        .where(and(managedBy(s.user.id), inArray(schema.jobs.businessId, s.businesses.map((b) => b.id)), inArray(schema.jobs.status, ["scheduled", "in_progress"])))
        .orderBy(asc(schema.jobs.startDate))
    : [];
  const progress = await progressFor(managed.map((m) => m.id));
  // This person's checklist items for today (what they tick off), by job.
  const meIds = view === "mine" ? await myStaffIds(s.user, s.businesses) : [];
  const tasks = await myTasksOn(meIds, s.businesses.map((b) => b.id), today, todays.filter((v) => v.work.kind === "job").map((v) => v.work.id));
  const taskJobs = [...new Map(tasks.map((t) => [t.job.id, t.job])).values()];
  // Before photos taken per job, to nudge the crew to take 5 before they start.
  const beforeCount = new Map(
    (taskJobs.length
      ? await db.select({ jobId: schema.jobPhotos.jobId, n: sql<number>`count(*)::int` }).from(schema.jobPhotos).where(and(inArray(schema.jobPhotos.jobId, taskJobs.map((j) => j.id)), eq(schema.jobPhotos.kind, "before"))).groupBy(schema.jobPhotos.jobId)
      : []
    ).map((r) => [r.jobId, r.n]),
  );
  // Before photos are asked for only until the work starts (anything on the job's checklist ticked, any day).
  const started = new Set(
    taskJobs.length
      ? (await db.selectDistinct({ jobId: schema.jobChecklistItems.jobId }).from(schema.jobChecklistItems).where(and(inArray(schema.jobChecklistItems.jobId, taskJobs.map((j) => j.id)), sql`${schema.jobChecklistItems.doneAt} is not null`))).map((r) => r.jobId)
      : [],
  );
  // Each card's checklist tasks (only this person's in "My jobs"); today's can be checked off there.
  const cardTasks = await tasksForVisits(visits, (v) => businessTz(v.business), view === "mine" ? meIds : null);
  const now = new Date(Math.round(Date.now() / 1800000) * 1800000);
  const cardJobs = [...new Set(visits.filter((v) => v.work.kind === "job").map((v) => v.work.id))];
  const pickJobs = [...new Set(visits.filter((v) => v.work.kind === "job" && v.type === "materials").map((v) => v.work.id))];
  const pickCounts = new Map(
    (pickJobs.length
      ? await db.select({ jobId: schema.jobMaterials.jobId, total: sql<number>`count(*)::int`, picked: sql<number>`count(${schema.jobMaterials.pickedAt})::int` }).from(schema.jobMaterials).where(and(inArray(schema.jobMaterials.jobId, pickJobs), eq(schema.jobMaterials.pending, false))).groupBy(schema.jobMaterials.jobId)
      : []
    ).map((r) => [r.jobId, r]),
  );
  const approved = new Set(cardJobs.length ? (await db.select({ id: schema.jobs.id }).from(schema.jobs).where(and(inArray(schema.jobs.id, cardJobs), sql`${schema.jobs.checklistApprovedAt} is not null`))).map((r) => r.id) : []);
  const card = (v: Visit) => (
    <VisitCard key={v.eventId + v.day} v={v} tz={businessTz(v.business)} replied={waiting.has(v.work.id) || waiting.has(v.leadId ?? "")} tasks={cardTasks.get(visitKey(v)) ?? []} today={v.day === today} approved={approved.has(v.work.id)} picks={v.type === "materials" ? pickCounts.get(v.work.id) ?? null : null} at={`${localDay(now, businessTz(v.business))}T${localTime(now, businessTz(v.business))}`} />
  );
  // Walkthroughs before quoting: to write up, coming up, ready to quote (and, for the office, requests not booked yet).
  const { walks, unbooked } = await fieldWalks(s, { mine: view === "mine", crew });
  const walkOrder = { write_up: 0, todo: 1, walked: 2, ready: 3 } as const;
  walks.sort((a, b) => walkOrder[a.state] - walkOrder[b.state] || a.start.getTime() - b.start.getTime());
  const byDay = new Map<string, Visit[]>();
  for (const v of later) (byDay.get(v.day) ?? byDay.set(v.day, []).get(v.day)!).push(v);

  // The crew's current task: the open one whose time covers this minute, else the next open one by time.
  const nowHm = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
  const openTasks = tasks.filter((t) => !t.i.doneAt).sort((a, z) => (a.i.startTime ?? "99").localeCompare(z.i.startTime ?? "99"));
  const nowTask = openTasks.find((t) => t.i.startTime && t.i.startTime <= nowHm && (!t.i.endTime || nowHm < t.i.endTime)) ?? openTasks[0];
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{crew ? `Hi ${s.user.name.split(" ")[0]}` : "Field app"}</h1>
          <p className="text-sm text-muted">{fmtYmd(today, { weekday: "long", month: "long", day: "numeric" })} · site visits and jobs {view === "mine" ? "you're on" : "for every crew"}</p>
        </div>
        {!crew && (
          <div className="flex gap-1 text-sm">
            {[["mine", "My jobs"], ["all", "All crews"]].map(([v, t]) => (
              <Link key={v} href={`/field?view=${v}`} className={`rounded-md px-2.5 py-1 ${view === v ? "bg-bg font-semibold" : "text-muted hover:text-ink"}`}>{t}</Link>
            ))}
          </div>
        )}
      </div>

      {view === "mine" && nowTask && (
        <Link href={`/field/${nowTask.job.id}#today`} className="card block border-2 border-accent bg-accent/5 hover:bg-accent/10" data-field-now>
          <div className="text-xs font-semibold uppercase tracking-wide text-accent">Now</div>
          <div className="mt-1 text-lg font-semibold">{nowTask.i.label}</div>
          <div className="text-sm text-muted">{nowTask.i.startTime ? `${hm12(nowTask.i.startTime)}${nowTask.i.endTime ? `–${hm12(nowTask.i.endTime)}` : ""} · ` : ""}{nowTask.job.name}{openTasks.length > 1 ? ` · then ${openTasks.length - 1} more` : ""}</div>
          <div className="mt-2 text-sm font-semibold text-accent">Open the job →</div>
        </Link>
      )}

      {managed.length > 0 && (
        <section className="card space-y-2 text-sm">
          <div className="card-title mb-0">Jobs you manage</div>
          <ul className="divide-y divide-line">
            {managed.map((m) => (
              <li key={m.id}>
                <Link href={`/field/${m.id}`} className="flex items-center justify-between gap-2 py-2 hover:text-accent">
                  <span className="min-w-0 truncate">{m.number && <span className="mr-1.5 rounded bg-bg px-1.5 font-mono text-xs font-semibold">{m.number}</span>}{m.name}</span>
                  <span className="shrink-0 text-xs text-muted">{m.startDate ? fmtYmd(m.startDate, { month: "short", day: "numeric" }) : "Not booked"}{progress.get(m.id) ? ` · ✓ ${progress.get(m.id)!.done}/${progress.get(m.id)!.total}` : ""}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {view === "mine" && !linked && (
        <p className="card text-sm text-muted">
          You&apos;re not on the crew list yet. {crew ? "Ask the office to add you on the Crew page with the same email you sign in with." : "Add yourself on a business's Crew page with the email you sign in with, or switch to All crews."}
        </p>
      )}

      {view === "mine" && linked && (
        <section className="card space-y-3 text-sm" data-my-tasks={tasks.length}>
          <div className="flex items-center justify-between gap-2">
            <div className="card-title mb-0">Your tasks today</div>
            {tasks.length > 0 && <span className="text-xs text-muted" data-my-done>{tasks.filter((t) => t.i.doneAt).length} of {tasks.length} done</span>}
          </div>
          {tasks.length === 0 && <p className="text-muted">No checklist tasks for you today.</p>}
          {taskJobs.map((j) => (
            <div key={j.id} className="space-y-1" data-my-job={j.id}>
              <Link href={`/field/${j.id}#checklist`} className="font-medium hover:text-accent">
                {j.number && <span className="mr-1.5 rounded bg-bg px-1.5 font-mono text-xs font-semibold">{j.number}</span>}{j.name} →
              </Link>
              {(beforeCount.get(j.id) ?? 0) < 5 && !started.has(j.id) && (
                <Link href={`/field/${j.id}#before-photos`} className="block rounded-md bg-accent/10 px-2 py-1 text-xs font-semibold text-accent" data-before-nudge={j.id}>
                  📸 Before you start: take 5 before photos ({beforeCount.get(j.id) ?? 0} of 5) →
                </Link>
              )}
              <ul className="space-y-0.5">
                {tasks.filter((t) => t.job.id === j.id).map(({ i }) => (
                  <li key={i.id} className="flex items-start gap-1.5" data-my-task={i.doneAt ? "done" : "open"}>
                    <span className={i.doneAt ? "text-good" : "text-muted"}>{i.doneAt ? "✓" : "○"}</span>
                    <span className={i.doneAt ? "text-muted line-through" : ""}>{i.startTime ? <span className="font-semibold">{hm12(i.startTime)}{i.endTime ? `–${hm12(i.endTime)}` : ""} · </span> : null}{i.label}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      {(walks.length > 0 || unbooked.length > 0) && (
        <section className="card space-y-3 text-sm" data-field-walks={walks.length}>
          <div>
            <div className="card-title mb-0">Walkthroughs before quoting</div>
            <p className="text-xs text-muted">Walk the job with the customer, then fill in the job description so the office can quote.</p>
          </div>
          {walks.length > 0 && (
            <ul className="divide-y divide-line">
              {walks.map((w) => <WalkRow key={w.leadId} w={w} />)}
            </ul>
          )}
          {unbooked.length > 0 && (
            <div className="space-y-1 border-t border-line pt-2" data-walks-unbooked={unbooked.length}>
              <div className="text-xs font-semibold uppercase tracking-wide text-muted">New requests with no walkthrough booked · {unbooked.length === 10 ? "newest 10" : unbooked.length}</div>
              <ul className="space-y-1">
                {unbooked.map((l) => {
                  const b = s.businesses.find((x) => x.id === l.businessId)!;
                  const badge = checkBadge(l.check);
                  return (
                    <li key={l.id}>
                      <Link href={`/b/${b.slug}/leads/${l.id}#site-visit`} className="flex items-center justify-between gap-2 hover:text-accent">
                        <span className="min-w-0 truncate">{l.number && <span className="mr-1.5 rounded bg-bg px-1.5 font-mono text-xs font-semibold">{l.number}</span>}{[/^[+(\d]/.test(l.first) ? "" : l.first, l.last].filter(Boolean).join(" ") || "Customer"} · {l.title}</span>
                        <span className="shrink-0 text-xs text-muted">{badge && badge.tone !== "good" ? <span className="mr-1 text-amber-700 dark:text-amber-300">{badge.label} ·</span> : null}Book a time →</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">Today · {todays.length}</h2>
        {todays.length === 0 ? <p className="card text-sm text-muted">Nothing scheduled today.</p> : todays.map(card)}
      </section>

      <section className="space-y-4">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">Next two weeks · {later.length}</h2>
        {later.length === 0 && <p className="card text-sm text-muted">Nothing else scheduled yet.</p>}
        {[...byDay].map(([day, list]) => (
          <div key={day} className="space-y-2">
            <div className="text-sm font-semibold">{fmtDay(list[0].start, businessTz(list[0].business))}</div>
            {list.map(card)}
          </div>
        ))}
      </section>
    </div>
  );
}

const WALK_STATE = {
  write_up: { label: "Visited: write it up", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  todo: { label: "To do", cls: "bg-violet-500/15 text-violet-700 dark:text-violet-300" },
  walked: { label: "Walked: finish the description", cls: "bg-accent/10 text-accent" },
  ready: { label: "Ready to quote", cls: "bg-green-500/15 text-green-700 dark:text-green-300" },
};

function WalkRow({ w }: { w: FieldWalk }) {
  const tz = businessTz(w.business);
  const st = WALK_STATE[w.state];
  const badge = checkBadge(w.check);
  return (
    <li data-walk-row={w.state}>
      <Link href={`/field/${w.leadId}${w.state === "todo" ? "" : "#describe"}`} className="block space-y-0.5 py-2 hover:text-accent">
        <div className="flex items-center gap-2">
          <span className="font-medium">{fmtDay(w.start, tz)} {fmtTime(w.start, tz)}</span>
          <span className={`pill text-[10px] ${st.cls}`}>{st.label}</span>
          <span className="ml-auto truncate text-xs text-muted">{w.business.name}</span>
        </div>
        <div className="truncate">{w.number && <span className="mr-1.5 rounded bg-bg px-1.5 font-mono text-xs font-semibold">{w.number}</span>}{w.customer} · {w.title}</div>
        {w.address && <div className="truncate text-xs text-muted">📍 {w.address}</div>}
        {badge && badge.tone !== "good" && w.state === "todo" && <div className={`text-xs font-semibold ${badge.tone === "bad" ? "text-red-600" : "text-amber-700 dark:text-amber-300"}`} data-walk-unconfirmed>{badge.tone === "bad" ? "✕" : "!"} {badge.label}: call them before driving out</div>}
      </Link>
    </li>
  );
}

function VisitCard({ v, tz, replied, tasks, today, at, approved, picks }: { v: Visit; tz: string; replied: boolean; tasks: ChecklistItem[]; today: boolean; at: string; approved: boolean; picks: { total: number; picked: number } | null }) {
  const where = v.work.address ?? v.customer.address;
  const doneAt = (d: Date) => d.toLocaleString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", ...(localDay(d, tz) === v.day ? {} : { month: "short", day: "numeric" }) });
  return (
    <div className="card space-y-2 p-3 hover:border-accent" data-visit={v.type} data-team={v.crew.length}>
    <Link href={`/field/${v.work.id}`} className="block space-y-1.5">
      <div className="flex items-center gap-2 text-sm">
        <span className="font-semibold">{fmtTime(v.start, tz)} – {fmtTime(v.end, tz)}</span>
        <span className={`pill text-[10px] ${v.type === "site_visit" ? "bg-violet-500/15 text-violet-700 dark:text-violet-300" : "bg-accent/10 text-accent"}`}>{v.type === "site_visit" ? "Site visit" : v.type === "job_work" ? "Job work" : BLOCK_KINDS[v.type as keyof typeof BLOCK_KINDS] ?? label(v.type)}</span>
        <span className="ml-auto flex items-center gap-1.5 truncate text-xs text-muted"><span className="h-2 w-2 shrink-0 rounded-full" style={{ background: v.business.color }} />{v.business.name}</span>
      </div>
      <div className="font-medium">
        {v.work.number && <span className="mr-1.5 rounded bg-bg px-1.5 font-mono text-xs font-semibold">{v.work.number}</span>}
        {v.work.name}
      </div>
      <div className="text-sm text-muted">
        {[/\d{3}/.test(v.customer.first) ? "" : v.customer.first, v.customer.last].filter(Boolean).join(" ") || "Customer"}
        {v.customer.phone && ` · ${prettyPhone(v.customer.phone)}`}
        {where && <div className="truncate">📍 {where}</div>}
      </div>
      {replied && <div className="text-sm font-semibold text-accent">💬 Customer replied, waiting for an answer</div>}
      {v.crew.length > 0 && <div className="text-xs text-muted">Team: {v.crew.map((c) => `${c.mine ? `${c.name} (you)` : c.name}${c.response === "yes" ? " ✓" : c.response === "no" ? " ✗" : ""}`).join(", ")}</div>}
      {v.crew.some((c) => c.mine && !c.response) && v.end > new Date() && <div className="text-xs font-semibold text-accent">Please confirm: open the job and tap “I&apos;ll be there” or “Can&apos;t make it”.</div>}
    </Link>
    {picks && picks.total > 0 && (
      <Link href={`/field/${v.work.id}#materials`} className="block rounded-md bg-amber-500/10 px-2 py-1 text-xs font-semibold text-amber-700 dark:text-amber-300" data-card-materials>
        🛒 Materials list: {picks.picked} of {picks.total} picked up →
      </Link>
    )}
    {tasks.length > 0 && (
      <BlockTasks
        slug={v.business.slug}
        jobId={v.work.id}
        at={at}
        canCheck={today && approved}
        waiting={today && !approved}
        tasks={tasks.map((i) => ({ id: i.id, label: i.label, detail: i.detail, steps: i.steps, time: i.startTime ? `${hm12(i.startTime)}${i.endTime ? `–${hm12(i.endTime)}` : ""}` : null, done: i.doneAt ? doneAt(i.doneAt) : null }))}
      />
    )}
    </div>
  );
}
