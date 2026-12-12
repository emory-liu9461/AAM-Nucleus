import Link from "next/link";
import { fmtTime, fmtYmd } from "@/lib/calendar";
import type { JobTimeline as Timeline, TimelineTask } from "@/lib/job-timeline";

/** Where the job is: one segment per work day (done, today, still to come), and the task happening now. */
export function JobTimeline({ t, tz, href }: { t: Timeline; tz: string; href: string }) {
  if (!t.days.length) return <p className="text-sm text-muted">Nothing scheduled yet.</p>;
  const first = t.days[0].day;
  const last = t.days[t.days.length - 1].day;
  const pos = t.dayIndex >= 0 ? `Day ${t.dayIndex + 1} of ${t.days.length}` : t.today < first ? `Starts ${fmtYmd(first, { month: "short", day: "numeric" })}` : t.today > last ? "Schedule finished" : `${t.days.filter((d) => d.day < t.today).length} of ${t.days.length} days done`;
  return (
    <div className="space-y-2" data-timeline data-timeline-days={t.days.length}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
        <span className="font-semibold" data-timeline-pos>{pos}</span>
        <span className="text-muted">{t.done} of {t.total} tasks done</span>
      </div>
      <ol className="flex gap-1" aria-label="Job timeline">
        {t.days.map((d) => {
          const state = d.day < t.today ? "done" : d.day === t.today ? "today" : "upcoming";
          return (
            <li key={d.day} className="min-w-0 flex-1" data-day={d.day} data-day-state={state} aria-current={state === "today" ? "date" : undefined}
              title={`${fmtYmd(d.day, { weekday: "short", month: "short", day: "numeric" })}\n${d.tasks.map((k) => `${fmtTime(k.start, tz)} ${k.label}`).join("\n")}`}>
              <span className={`block h-1.5 rounded-full ${state === "done" ? "bg-accent" : state === "today" ? "bg-accent ring-2 ring-accent/40" : "bg-line"}`} />
              <span className={`mt-1 block truncate text-[11px] ${state === "today" ? "font-semibold" : "text-muted"}`}>{fmtYmd(d.day, { month: "short", day: "numeric" })}</span>
            </li>
          );
        })}
      </ol>
      {t.current ? <TaskLine kind="Now" task={t.current} tz={tz} /> : t.next ? <TaskLine kind="Next" task={t.next} tz={tz} /> : null}
      <Link href={href} className="inline-block text-xs font-medium text-accent hover:underline" data-timeline-details>Full schedule, crew and checklist in the job →</Link>
    </div>
  );
}

function TaskLine({ kind, task, tz }: { kind: "Now" | "Next"; task: TimelineTask; tz: string }) {
  return (
    <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-2.5 py-1.5 text-sm ${kind === "Now" ? "border-accent/50 bg-accent/10" : "border-line"}`} data-timeline-task={kind.toLowerCase()}>
      <span className={`text-xs font-semibold uppercase ${kind === "Now" ? "text-accent" : "text-muted"}`}>{kind}</span>
      <span className="font-medium">{task.label}</span>
      <span className="text-xs text-muted">{kind === "Next" ? `${fmtYmd(task.day, { weekday: "short", month: "short", day: "numeric" })}, ` : ""}{fmtTime(task.start, tz)} – {fmtTime(task.end, tz)}</span>
      <span className="flex flex-wrap gap-1">
        {task.crew.length === 0 && <span className="text-xs text-muted">No crew assigned</span>}
        {task.crew.map((c) => (
          <span key={c.staffId} className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-xs" data-timeline-crew>
            <span className="h-2 w-2 rounded-full" style={{ background: c.color }} />{c.name}
          </span>
        ))}
      </span>
    </div>
  );
}
