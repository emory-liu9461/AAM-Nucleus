import type { ChecklistItem, StaffMember } from "@/db/schema";
import { addDays, fmtYmd } from "@/lib/calendar";
import { SECTION_COLORS, hm12, itemCrew, planOrder } from "@/lib/checklist";

const DAY_W = 252; // px per day (18 px an hour)
const LABEL_W = 170;
const DAY_FROM = 6 * 60; // each day column runs 6:00 AM…
const DAY_TO = 20 * 60; // …to 8:00 PM

const TICKS: [number, string][] = [[8 * 60, "8a"], [12 * 60, "12p"], [16 * 60, "4p"]];
const mins = (t: string | null, fallback: number) => (t ? +t.slice(0, 2) * 60 + +t.slice(3) : fallback);
// Outline colours for items with no times (spelled out so Tailwind keeps them).
const OUTLINE: Record<string, string> = { "Set-up": "text-sky-600", Protection: "text-violet-600", Materials: "text-amber-600", Scope: "text-accent", Finish: "text-emerald-600" };
const fmtH = (h: number) => String(Math.round(h * 10) / 10);
const frac = (m: number) => Math.min(1, Math.max(0, (m - DAY_FROM) / (DAY_TO - DAY_FROM)));

/**
 * The job's plan as a Gantt chart: the same items, numbered and in the same order as the checklist.
 * One column per day across the whole job (it scrolls sideways); bars sit at their times of day.
 * Done items are faded; overdue ones are outlined in red.
 */
export function PlanGantt({
  list,
  staff,
  today,
  from,
  to,
  workCrew = [],
}: {
  list: ChecklistItem[];
  workCrew?: string[]; // the job's crew: everyone does an item unless picked or unticked
  staff: Pick<StaffMember, "id" | "name">[];
  today: string;
  from?: string | null; // the job's first and last days, so the chart covers all of it
  to?: string | null;
}) {
  const rows = planOrder(list);
  const dated = rows.filter((i) => i.startDate);
  if (!dated.length)
    return <p className="text-sm text-muted">Give checklist items a date (or write lines like &ldquo;Day 2 9am-11am: Paint walls&rdquo;) to see the plan here.</p>;
  const ends = [...dated.map((i) => i.startDate!), ...dated.map((i) => i.dueDate ?? i.startDate!), ...(from ? [from] : []), ...(to ? [to] : [])].sort();
  const first = ends[0];
  let last = ends[ends.length - 1];
  while (Math.round((Date.parse(last) - Date.parse(first)) / 864e5) < 6) last = addDays(last, 1); // at least a week
  const days: string[] = [];
  for (let d = first; d <= last && days.length < 90; d = addDays(d, 1)) days.push(d);
  const idx = (d: string) => Math.max(0, Math.min(days.length - 1, days.indexOf(d) === -1 ? (d < first ? 0 : days.length - 1) : days.indexOf(d)));
  const who = new Map(staff.map((s) => [s.id, s.name]));
  const width = LABEL_W + days.length * DAY_W;
  const todayAt = days.indexOf(today);
  return (
    <div>
      <div className="w-full max-w-full overflow-x-auto rounded-lg border border-line">
        <div className="relative overflow-hidden text-xs" style={{ width }}>
          {/* day stripes */}
          <div className="pointer-events-none absolute inset-y-0 flex" style={{ left: LABEL_W }}>
            {days.map((d) => {
              const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
              return (
                <div key={d} className={`relative h-full border-l border-line ${d === today ? "bg-accent/10" : wd === 0 || wd === 6 ? "bg-bg/60" : ""}`} style={{ width: DAY_W }}>
                  {TICKS.map(([m]) => <div key={m} className="absolute inset-y-0 border-l border-dashed border-line/60" style={{ left: frac(m) * DAY_W }} />)}
                </div>
              );
            })}
          </div>
          {/* header */}
          <div className="sticky top-0 flex border-b border-line">
            <div className="sticky left-0 z-10 shrink-0 bg-panel px-2 py-1.5 font-semibold text-muted" style={{ width: LABEL_W }}>#  Item</div>
            {days.map((d) => (
              <div key={d} className={`relative shrink-0 pb-3.5 pt-1 text-center ${d === today ? "font-bold text-accent" : "text-muted"}`} style={{ width: DAY_W }}>
                {fmtYmd(d, { weekday: "short", month: "short", day: "numeric" })}
                {TICKS.map(([m, t]) => (
                  <span key={m} className="absolute bottom-0.5 -translate-x-1/2 text-[9px] font-normal text-muted" style={{ left: frac(m) * DAY_W }}>{t}</span>
                ))}
              </div>
            ))}
          </div>
          {rows.map((i, r) => {
            const late = !i.doneAt && !!i.startDate && (i.dueDate ?? i.startDate) < today;
            const a = i.startDate ? idx(i.startDate) + frac(mins(i.startTime, DAY_FROM)) : 0;
            const z = i.startDate ? idx(i.dueDate ?? i.startDate) + frac(mins(i.endTime, i.startTime && !i.endTime ? mins(i.startTime, 0) + 60 : DAY_TO)) : 0;
            const when = i.startTime ? `${hm12(i.startTime)}${i.endTime ? `–${hm12(i.endTime)}` : ""}` : "";
            const crew = itemCrew(i, workCrew);
            const name = crew.map((id) => who.get(id)).filter(Boolean).join(", ");
            // Work hours: the time each day × the days it covers × the people on it (timed items only).
            const perDay = i.startTime && i.endTime ? Math.max(0, mins(i.endTime, 0) - mins(i.startTime, 0)) / 60 : 0;
            const nDays = i.startDate ? Math.max(1, Math.round((Date.parse(i.dueDate ?? i.startDate) - Date.parse(i.startDate)) / 864e5) + 1) : 0;
            const people = Math.max(1, crew.length);
            const total = perDay * nDays * people;
            const hrs = total > 0 ? `${fmtH(total)}h` : "";
            const hrsWhy = total > 0 ? `${fmtH(perDay)} h a day${nDays > 1 ? ` × ${nDays} days` : ""}${people > 1 ? ` × ${people} people` : ""} = ${fmtH(total)} work hours` : "";
            return (
              <div key={i.id} className="relative flex h-8 items-center border-b border-line/50 last:border-b-0">
                <div className={`sticky left-0 z-10 flex h-full shrink-0 items-center gap-1.5 bg-panel px-2 ${i.doneAt ? "text-muted line-through" : ""}`} style={{ width: LABEL_W }} title={i.label}>
                  <span className="w-5 shrink-0 text-right font-mono text-muted">{r + 1}</span>
                  <span className={`h-2.5 w-2.5 shrink-0 rounded-sm ${SECTION_COLORS[i.section] ?? "bg-gray-500"}`} />
                  <span className="truncate">{i.label}</span>
                </div>
                {i.startDate ? (() => {
                  const left = LABEL_W + a * DAY_W;
                  const w = Math.max(14, (z - a) * DAY_W);
                  // No times: an outline across the day, so it doesn't look booked (it books nobody).
                  const untimed = !i.startTime;
                  const text = `${i.doneAt ? "✓ " : ""}${[untimed ? "no time set" : when, name].filter(Boolean).join(" · ") || i.section}`;
                  const badge = hrs ? hrs.length * 6 + 8 : 0;
                  const fits = w >= text.length * 5.5 + 12 + badge; // roughly: short bars put their text after the bar
                  return (
                    <>
                      <div
                        className={`absolute flex h-6 items-center overflow-hidden rounded ${w < 34 ? "justify-center px-0" : "px-1.5"} text-[10px] font-medium ${untimed ? `border border-dashed border-current bg-transparent ${OUTLINE[i.section] ?? "text-gray-500"}` : `text-white ${SECTION_COLORS[i.section] ?? "bg-gray-500"}`} ${i.doneAt ? "opacity-40" : ""} ${late ? "ring-2 ring-bad" : ""}`}
                        style={{ left, width: w }}
                        title={`${r + 1}. ${i.label} · ${fmtYmd(i.startDate!, { month: "short", day: "numeric" })}${i.dueDate && i.dueDate !== i.startDate ? ` – ${fmtYmd(i.dueDate, { month: "short", day: "numeric" })}` : ""}${when ? ` · ${when}` : ""}${name ? ` · ${name}` : ""}${hrsWhy ? ` · ${hrsWhy}` : ""}`}
                        data-bar-hours={hrs ? fmtH(total) : undefined}
                        data-bar-untimed={untimed ? "" : undefined}
                      >
                        {hrs && <span className={`shrink-0 font-bold ${w < badge ? "text-[9px]" : ""} ${fits ? "mr-1.5 rounded bg-black/20 px-1" : ""}`}>{hrs}</span>}
                        {fits && <span className="truncate">{text}</span>}
                      </div>
                      {!fits && <span className={`pointer-events-none absolute whitespace-nowrap text-[10px] ${i.doneAt ? "text-muted line-through" : "text-ink"}`} style={{ left: left + w + 4 }}>{text}</span>}
                    </>
                  );
                })() : (
                  <span className="absolute text-[10px] italic text-muted" style={{ left: LABEL_W + 6 }}>no date yet</span>
                )}
              </div>
            );
          })}
          {todayAt >= 0 && <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-accent/60" style={{ left: LABEL_W + todayAt * DAY_W }} />}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-muted">
        {Object.entries(SECTION_COLORS).map(([k, c]) => <span key={k} className="flex items-center gap-1"><span className={`h-2.5 w-2.5 rounded-sm ${c}`} />{k}</span>)}
        <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm ring-2 ring-bad" />Overdue</span>
        <span className="flex items-center gap-1"><span className="h-2.5 w-3.5 rounded-sm border border-dashed border-muted" />No time set (books nobody)</span>
        <span>Numbers in the bars are work hours (time × days × people) · each day runs 6 AM – 8 PM · scroll sideways for more days</span>
      </div>
    </div>
  );
}
