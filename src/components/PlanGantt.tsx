import type { ChecklistItem, StaffMember } from "@/db/schema";
import { addDays, fmtYmd } from "@/lib/calendar";

const COLORS: Record<string, string> = {
  "Set-up": "bg-sky-500",
  Protection: "bg-violet-500",
  Materials: "bg-amber-500",
  Scope: "bg-accent",
  Finish: "bg-emerald-500",
};

/**
 * The job's plan as a Gantt chart: one row per dated checklist item, one column per day.
 * Done items are faded; overdue ones are outlined in red.
 */
export function PlanGantt({ list, staff, today }: { list: ChecklistItem[]; staff: Pick<StaffMember, "id" | "name">[]; today: string }) {
  const dated = list.filter((i) => i.startDate).sort((a, z) => a.startDate!.localeCompare(z.startDate!) || a.position - z.position);
  if (!dated.length)
    return <p className="text-sm text-muted">Give checklist items a start and due date (or write lines like &ldquo;Day 2-3: Paint walls&rdquo;) to see the plan here.</p>;
  const first = dated[0].startDate!;
  const last = dated.reduce((m, i) => ((i.dueDate ?? i.startDate!) > m ? i.dueDate ?? i.startDate! : m), first);
  const days: string[] = [];
  for (let d = first; d <= last && days.length < 60; d = addDays(d, 1)) days.push(d);
  const col = (d: string) => Math.max(0, Math.min(days.length - 1, days.indexOf(d) === -1 ? (d < first ? 0 : days.length - 1) : days.indexOf(d)));
  const who = new Map(staff.map((s) => [s.id, s.name]));
  const grid = { gridTemplateColumns: `minmax(9rem, 14rem) repeat(${days.length}, minmax(2.25rem, 1fr))` };
  return (
    <div className="overflow-x-auto">
      <div className="grid min-w-max gap-y-1 text-xs" style={grid}>
        <div />
        {days.map((d) => (
          <div key={d} className={`px-0.5 text-center ${d === today ? "font-bold text-accent" : "text-muted"}`}>
            <div>{fmtYmd(d, { weekday: "narrow" })}</div>
            <div>{fmtYmd(d, { day: "numeric" })}</div>
          </div>
        ))}
        {dated.map((i, r) => {
          const a = col(i.startDate!);
          const z = col(i.dueDate ?? i.startDate!);
          const late = !i.doneAt && (i.dueDate ?? i.startDate!) < today;
          return (
            <div key={i.id} className="contents">
              <div className={`truncate pr-2 ${i.doneAt ? "text-muted line-through" : ""}`} style={{ gridRow: r + 2, gridColumn: 1 }} title={i.label}>{i.label}</div>
              <div className="relative h-6" style={{ gridRow: r + 2, gridColumn: `${a + 2} / ${z + 3}` }}>
                <div
                  className={`flex h-full items-center overflow-hidden rounded px-1.5 text-[10px] font-medium text-white ${COLORS[i.section] ?? "bg-gray-500"} ${i.doneAt ? "opacity-40" : ""} ${late ? "ring-2 ring-bad" : ""}`}
                  title={`${i.label} · ${fmtYmd(i.startDate!, { month: "short", day: "numeric" })}${i.dueDate && i.dueDate !== i.startDate ? ` – ${fmtYmd(i.dueDate, { month: "short", day: "numeric" })}` : ""}${i.assigneeId ? ` · ${who.get(i.assigneeId) ?? ""}` : ""}`}
                >
                  <span className="truncate">{i.doneAt ? "✓ " : ""}{i.assigneeId ? who.get(i.assigneeId) : i.section}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-muted">
        {Object.entries(COLORS).map(([k, c]) => <span key={k} className="flex items-center gap-1"><span className={`h-2.5 w-2.5 rounded-sm ${c}`} />{k}</span>)}
        <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm ring-2 ring-bad" />Overdue</span>
      </div>
    </div>
  );
}
