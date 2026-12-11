import type { StaffMember } from "@/db/schema";
import { ActionForm } from "@/components/ActionForm";
import { addCrewBlocks, copyCrewDay, removeCrewBlock } from "@/app/staff-actions";
import { BLOCK_KINDS, addDays, fmtYmd } from "@/lib/calendar";

export type DayBlock = { eventId: string; staffId: string; type: string; title: string; from: number; to: number; thisJob: boolean };

const START = 6 * 60; // 6:00
const END = 21 * 60; // 21:00
const SLOTS = (END - START) / 30;
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const ampm = (m: number) => {
  const h = Math.floor(m / 60);
  return `${h % 12 || 12}${m % 60 ? `:${String(m % 60).padStart(2, "0")}` : ""}${h < 12 ? "a" : "p"}`;
};
const TIMES = Array.from({ length: (24 * 60) / 30 }, (_, i) => i * 30);
const STYLE: Record<string, string> = {
  job_work: "bg-amber-500 text-white",
  site_visit: "bg-violet-600 text-white",
  travel: "bg-sky-500 text-white",
  materials: "bg-fuchsia-500 text-white",
  break: "bg-gray-400 text-white",
  prep: "bg-teal-500 text-white",
};
const hours = (m: number) => `${Math.round((m / 60) * 10) / 10} h`;

/**
 * One day of the crew's time, per person, in 30-minute steps: time on this job (on site, travel,
 * material pickups, breaks) in colour, their other bookings in grey. Below: book more time and
 * copy the day to another day.
 */
export function CrewDayPlanner({
  slug,
  jobId,
  day,
  staff,
  blocks,
  tasks,
  planDays,
  usual,
}: {
  slug: string;
  jobId: string;
  day: string;
  staff: Pick<StaffMember, "id" | "name" | "title">[];
  blocks: DayBlock[];
  tasks: { id: string; label: string }[];
  planDays: string[]; // days this job already has time booked
  usual: { minutes: number; why: string }; // suggested travel to this job
}) {
  const first = Math.min(START, ...blocks.map((b) => b.from));
  const last = Math.max(END, ...blocks.map((b) => b.to));
  const from = Math.floor(first / 60) * 60;
  const slots = Math.ceil((last - from) / 30) || SLOTS;
  const grid = { gridTemplateColumns: `minmax(7rem, 10rem) repeat(${slots}, minmax(1.4rem, 1fr))` };
  const people = staff.filter((s) => blocks.some((b) => b.staffId === s.id)).concat(staff.filter((s) => !blocks.some((b) => b.staffId === s.id)));
  const nav = (d: string) => `?day=${d}#planner`;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <a className="btn-ghost px-2 py-1" href={nav(addDays(day, -1))} aria-label="Previous day">‹</a>
        <form method="get" action="#planner" className="flex items-center gap-1">
          <input type="date" name="day" defaultValue={day} className="input w-auto py-1" aria-label="Day" />
          <button className="btn-ghost px-2 py-1">Go</button>
        </form>
        <a className="btn-ghost px-2 py-1" href={nav(addDays(day, 1))} aria-label="Next day">›</a>
        <span className="font-semibold">{fmtYmd(day, { weekday: "long", month: "long", day: "numeric" })}</span>
        {planDays.length > 0 && (
          <span className="flex flex-wrap gap-1 text-xs">
            {planDays.slice(0, 14).map((d) => (
              <a key={d} href={nav(d)} className={`rounded px-1.5 py-0.5 ${d === day ? "bg-accent text-white" : "bg-bg hover:bg-accent/10"}`}>{fmtYmd(d, { month: "short", day: "numeric" })}</a>
            ))}
          </span>
        )}
      </div>

      {people.length === 0 ? (
        <p className="text-sm text-muted">Add crew members on the Staff page first.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line">
          <div className="grid min-w-max text-[11px]" style={grid}>
            <div className="sticky left-0 z-10 border-b border-line bg-panel" />
            {Array.from({ length: slots }, (_, i) => (
              <div key={i} className={`border-b border-line py-1 text-muted ${i % 2 ? "" : "border-l"}`}>{i % 2 ? "" : <span className="pl-0.5">{ampm(from + i * 30)}</span>}</div>
            ))}
            {people.map((p, r) => {
              const mine = blocks.filter((b) => b.staffId === p.id);
              const onJob = mine.filter((b) => b.thisJob);
              const total = (t: string) => onJob.filter((b) => b.type === t).reduce((s, b) => s + b.to - b.from, 0);
              return (
                <div key={p.id} className="contents">
                  <div className="sticky left-0 z-10 border-b border-line bg-panel px-2 py-1.5" style={{ gridRow: r + 2, gridColumn: 1 }}>
                    <div className="truncate font-semibold">{p.name}</div>
                    <div className="truncate text-[10px] text-muted">
                      {onJob.length ? [total("job_work") && `${hours(total("job_work"))} on site`, total("travel") && `${hours(total("travel"))} travel`, total("materials") && `${hours(total("materials"))} pickup`].filter(Boolean).join(" · ") || "—" : p.title ?? "Free"}
                    </div>
                  </div>
                  {Array.from({ length: slots }, (_, i) => (
                    <div key={i} className={`border-b border-line ${i % 2 ? "" : "border-l"} ${i % 2 ? "" : ""}`} style={{ gridRow: r + 2, gridColumn: i + 2 }} />
                  ))}
                  {mine.map((b) => (
                    <div
                      key={b.eventId}
                      className={`z-[1] my-1 flex items-center overflow-hidden rounded px-1 text-[10px] font-medium ${b.thisJob ? STYLE[b.type] ?? "bg-accent text-white" : "bg-[repeating-linear-gradient(45deg,var(--tw-gradient-from),var(--tw-gradient-from)_4px,transparent_4px,transparent_8px)] from-gray-400/40 text-muted ring-1 ring-gray-400/60"}`}
                      style={{ gridRow: r + 2, gridColumn: `${Math.max(0, (b.from - from) / 30) + 2} / ${Math.min(slots, (b.to - from) / 30) + 2}` }}
                      title={`${hm(b.from)}–${hm(b.to)} · ${b.thisJob ? BLOCK_KINDS[b.type as keyof typeof BLOCK_KINDS] ?? b.title : `Other job: ${b.title}`}`}
                    >
                      <span className="truncate">{b.thisJob ? (b.type === "job_work" ? b.title.replace(/ \(.*\)$/, "") : BLOCK_KINDS[b.type as keyof typeof BLOCK_KINDS] ?? b.title) : b.title}</span>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-3 text-[11px] text-muted">
        {Object.entries(BLOCK_KINDS).map(([k, v]) => <span key={k} className="flex items-center gap-1"><span className={`h-2.5 w-2.5 rounded-sm ${STYLE[k]}`} />{v}</span>)}
        <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-gray-400/40 ring-1 ring-gray-400/60" />Booked on another job</span>
      </div>

      {blocks.some((b) => b.thisJob) && (
        <ul className="divide-y divide-line rounded-lg border border-line text-sm">
          {blocks.filter((b) => b.thisJob).sort((a, z) => a.from - z.from).map((b) => (
            <li key={b.eventId} className="flex items-center gap-2 px-2.5 py-1.5">
              <span className={`h-2.5 w-2.5 shrink-0 rounded-sm ${STYLE[b.type] ?? "bg-accent"}`} />
              <span className="w-24 shrink-0 tabular-nums text-muted">{hm(b.from)}–{hm(b.to)}</span>
              <span className="w-28 shrink-0 truncate font-medium">{staff.find((s) => s.id === b.staffId)?.name}</span>
              <span className="min-w-0 flex-1 truncate">{(() => {
                const k = BLOCK_KINDS[b.type as keyof typeof BLOCK_KINDS] ?? b.type;
                return b.title.toLowerCase().startsWith(k.split(" ")[0].toLowerCase()) ? b.title : `${k}: ${b.title}`;
              })()}</span>
              <form action={removeCrewBlock.bind(null, slug, jobId, b.eventId)}><button className="text-xs text-bad hover:underline">Remove</button></form>
            </li>
          ))}
        </ul>
      )}

      <div className="rounded-lg border border-dashed border-line p-3">
        <div className="mb-2 text-sm font-semibold">Book time on {fmtYmd(day, { weekday: "short", month: "short", day: "numeric" })}</div>
        <ActionForm action={addCrewBlocks.bind(null, slug, jobId)} submit="Book time" pendingText="Booking and sending invites…" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <input type="hidden" name="date" value={day} />
          <fieldset className="sm:col-span-2 lg:col-span-4">
            <legend className="mb-1 text-xs font-medium text-muted">Who</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {staff.map((s) => <label key={s.id} className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="who" value={s.id} />{s.name}</label>)}
            </div>
          </fieldset>
          <label className="field">What
            <select name="kind" className="input" defaultValue="job_work">
              {Object.entries(BLOCK_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="field">From
            <select name="start" className="input" defaultValue="08:00">{TIMES.map((m) => <option key={m} value={hm(m)}>{ampm(m)}</option>)}</select>
          </label>
          <label className="field">To
            <select name="end" className="input" defaultValue="12:00">{TIMES.slice(1).concat([]).map((m) => <option key={m} value={hm(m)}>{ampm(m)}</option>)}</select>
          </label>
          <label className="field">Task (optional)
            <select name="itemId" className="input" defaultValue="">
              <option value="">The job in general</option>
              {tasks.map((t) => <option key={t.id} value={t.id}>{t.label.slice(0, 70)}</option>)}
            </select>
          </label>
          <fieldset className="grid gap-2 rounded-md bg-bg/60 p-2 sm:col-span-2 sm:grid-cols-3 lg:col-span-4">
            <legend className="px-1 text-xs font-medium text-muted">Before and after time on site (added automatically)</legend>
            <label className="field">Travel there
              <select name="travel" className="input" defaultValue="auto">
                <option value="auto">Suggest for each person ({usual.minutes} min from the shop)</option>
                <option value="none">None</option>
                {[30, 60, 90, 120].map((m) => <option key={m} value={m}>{m} min</option>)}
              </select>
            </label>
            <label className="field">Prep / load up first
              <select name="prep" className="input" defaultValue="30">
                {[0, 30, 60, 90].map((m) => <option key={m} value={m}>{m ? `${m} min` : "None"}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-1.5 self-end pb-2 text-sm"><input type="checkbox" name="travelBack" />Travel back after</label>
            <p className="text-xs text-muted sm:col-span-3">
              Travel suggestion: {usual.why}. Someone coming from another job that day gets no prep and the drive from there (30 min in the same town, longer between towns). Only for &ldquo;On site&rdquo; time.
            </p>
          </fieldset>
          <label className="field sm:col-span-2 lg:col-span-4">Note<input name="note" className="input" maxLength={300} placeholder="e.g. Home Depot Oshawa – 4 gal Hale Navy, rollers · or: from the shop, 40 min drive" /></label>
          <div className="flex flex-wrap gap-4 text-xs sm:col-span-2 lg:col-span-4">
            <label className="flex items-center gap-1.5"><input type="checkbox" name="allowOverlap" />Allow overlap with their other bookings</label>
            <label className="flex items-center gap-1.5"><input type="checkbox" name="tellCustomer" />Text the customer the arrival time (on-site time only)</label>
          </div>
        </ActionForm>
        <p className="mt-2 text-xs text-muted">Each person gets their time in their calendar and Field app. Travel, pickups and breaks are only for the crew; the customer never sees them.</p>
      </div>

      {blocks.some((b) => b.thisJob) && (
        <ActionForm action={copyCrewDay.bind(null, slug, jobId)} submit="Copy this day" className="flex flex-wrap items-end gap-2 text-sm">
          <input type="hidden" name="from" value={day} />
          <label className="field">Copy everyone&apos;s time on this job to<input type="date" name="to" className="input w-auto" required defaultValue={addDays(day, 1)} /></label>
          <label className="flex items-center gap-1.5 pb-2 text-xs"><input type="checkbox" name="allowOverlap" />Allow overlap</label>
        </ActionForm>
      )}
    </div>
  );
}
