import { ActionForm } from "@/components/ActionForm";
import { saveHoursGrid } from "@/app/staff-actions";
import { fmtYmd } from "@/lib/calendar";
import type { HoursCell } from "@/lib/checklist";
import { HoursFill } from "@/components/HoursFill";

const TIMES = Array.from({ length: 34 }, (_, i) => 5 * 60 + i * 30); // 5:00 … 21:30
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const ampm = (m: number) => {
  const h = Math.floor(m / 60);
  return `${h % 12 || 12}:${String(m % 60).padStart(2, "0")}${h < 12 ? "a" : "p"}`;
};
const mins = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3);
const hrs = (m: number) => (m ? `${Math.round((m / 60) * 10) / 10} h` : "");

function TimeSelect({ name, value, label }: { name: string; value: string; label: string }) {
  return (
    <select name={name} defaultValue={value} aria-label={label} className="input w-full min-w-0 px-1 py-0.5 text-xs">
      <option value="">—</option>
      {TIMES.map((m) => <option key={m} value={hm(m)}>{ampm(m)}</option>)}
    </select>
  );
}

/**
 * Each person's hours on site for each day of the job, in 30-minute steps, set by whoever runs
 * the job (the office or the job's manager). Saving books everyone at once, with prep and travel
 * before it, and sends calendar updates.
 */
export function HoursGrid({
  slug,
  jobId,
  days,
  staff,
  cells,
  today,
  needed = null,
  window,
}: {
  slug: string;
  jobId: string;
  days: string[];
  staff: { id: string; name: string; title: string | null }[];
  cells: Map<string, HoursCell>;
  today: string;
  needed?: { hours: number; fromQuote: boolean } | null;
  window?: { from: string; to: string };
}) {
  if (!staff.length) return <p className="text-sm text-muted">Add crew members on the Staff page first.</p>;
  const total = (pred: (staffId: string, day: string) => boolean) =>
    [...cells.entries()].reduce((s, [k, c]) => {
      const [staffId, day] = [k.slice(0, 36), k.slice(37)];
      return pred(staffId, day) ? s + mins(c.to) - mins(c.from) : s;
    }, 0);
  const grid = { gridTemplateColumns: `minmax(8rem, 11rem) repeat(${days.length}, minmax(6.5rem, 1fr)) 4rem` };
  return (
    <ActionForm action={saveHoursGrid.bind(null, slug, jobId)} submit="Save hours" pendingText="Saving and sending calendar updates…" className="space-y-3">
      <HoursFill needed={needed?.hours ?? null} fromQuote={needed?.fromQuote ?? false} window={window ?? { from: days[0], to: days[days.length - 1] }} days={days} staff={staff} />
      <div className="overflow-x-auto rounded-lg border border-line">
        <div className="grid min-w-max text-xs" style={grid}>
          <div className="sticky left-0 z-10 border-b border-line bg-panel p-2 font-semibold">Crew</div>
          {days.map((d) => (
            <div key={d} className={`border-b border-l border-line p-2 text-center font-semibold ${d === today ? "text-accent" : ""} ${[0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay()) ? "bg-bg/60" : ""}`}>
              {fmtYmd(d, { weekday: "short", month: "short", day: "numeric" })}
            </div>
          ))}
          <div className="border-b border-l border-line p-2 text-center font-semibold">Total</div>
          {staff.map((s) => (
            <div key={s.id} className="contents">
              <div className="sticky left-0 z-10 border-b border-line bg-panel p-2">
                <div className="truncate font-semibold">{s.name}</div>
                {s.title && <div className="truncate text-[10px] text-muted">{s.title}</div>}
              </div>
              {days.map((d) => {
                const c = cells.get(`${s.id}_${d}`);
                return (
                  <div key={d} className={`border-b border-l border-line p-1 ${c ? "bg-amber-500/10" : ""}`} title={c?.by ? `Assigned by ${c.by}` : undefined}>
                    <div className="grid grid-cols-2 gap-0.5">
                      <TimeSelect name={`h_${s.id}_${d}_from`} value={c?.from ?? ""} label={`${s.name} ${d} start`} />
                      <TimeSelect name={`h_${s.id}_${d}_to`} value={c?.to ?? ""} label={`${s.name} ${d} end`} />
                    </div>
                    {c && <div className="mt-0.5 truncate text-[10px] text-muted">{hrs(mins(c.to) - mins(c.from))}{c.parts > 1 ? ` · ${c.parts} blocks` : ""}{c.by ? ` · by ${c.by.split(" ")[0]}` : ""}</div>}
                  </div>
                );
              })}
              <div className="border-b border-l border-line p-2 text-center font-semibold tabular-nums">{hrs(total((id) => id === s.id))}</div>
            </div>
          ))}
          <div className="sticky left-0 z-10 bg-panel p-2 font-semibold">Crew hours</div>
          {days.map((d) => <div key={d} className="border-l border-line p-2 text-center font-semibold tabular-nums">{hrs(total((_, day) => day === d))}</div>)}
          <div className="border-l border-line p-2 text-center font-semibold tabular-nums">{hrs(total(() => true))}</div>
        </div>
      </div>
      <div className="flex flex-wrap gap-4 text-xs">
        <label className="flex items-center gap-1.5"><input type="checkbox" name="autoTravel" defaultChecked />Add prep and travel before each person&apos;s start (suggested)</label>
        <label className="flex items-center gap-1.5"><input type="checkbox" name="allowOverlap" />Allow overlap with their other bookings</label>
      </div>
      <p className="text-xs text-muted">Pick a start and end for each person and day (— for none). Changing a day replaces that person&apos;s on-site, prep and travel time on this job that day. Each person gets the change in their calendar and Field app.</p>
    </ActionForm>
  );
}
