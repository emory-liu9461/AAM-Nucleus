import type { ChecklistItem, StaffMember } from "@/db/schema";
import { ActionForm } from "@/components/ActionForm";
import { addItems, removeItem, saveList, toggleItem, updateItem } from "@/app/checklist-actions";
import { HALF_HOURS, SECTIONS, SECTION_COLORS, checklistProgress, crewOf, hm12, planOrder } from "@/lib/checklist";
import { fmtYmd } from "@/lib/calendar";

const dayName = (d: string) => fmtYmd(d, { weekday: "short", month: "short", day: "numeric" });

/** "9:00 AM – 11:00 AM", "Dec 21 8:30 AM – Dec 23 4:00 PM", "Dec 21 – 23"… */
export function whenText(i: Pick<ChecklistItem, "startDate" | "dueDate" | "startTime" | "endTime">, withDay = false) {
  if (!i.startDate) return "";
  const multi = !!i.dueDate && i.dueDate !== i.startDate;
  const a = [withDay || multi ? fmtYmd(i.startDate, { month: "short", day: "numeric" }) : "", hm12(i.startTime)].filter(Boolean).join(" ");
  const z = [multi ? fmtYmd(i.dueDate!, { month: "short", day: "numeric" }) : "", hm12(i.endTime)].filter(Boolean).join(" ");
  return z ? `${a} – ${z}` : a;
}

function TimeSelect({ name, value, label }: { name: string; value: string | null; label: string }) {
  return (
    <select name={name} className="input" defaultValue={value ?? ""} aria-label={label}>
      <option value="">—</option>
      {HALF_HOURS.map((t) => <option key={t} value={t}>{hm12(t)}</option>)}
    </select>
  );
}

/**
 * Pick one or more crew members for an item (none = anyone on the job). The job's crew is listed
 * first; everyone else is under "Other crew".
 */
function WhoPick({ name, value, staff, jobCrew, compact = false }: { name: string; value: string[]; staff: Pick<StaffMember, "id" | "name">[]; jobCrew: string[]; compact?: boolean }) {
  if (!staff.length) return <span className="text-xs text-muted">Add crew on the Staff page</span>;
  const onJob = jobCrew.length ? staff.filter((p) => jobCrew.includes(p.id)) : staff;
  const others = jobCrew.length ? staff.filter((p) => !jobCrew.includes(p.id)) : [];
  const box = (p: Pick<StaffMember, "id" | "name">) => (
    <label key={p.id} className="flex items-center gap-1.5 whitespace-nowrap font-normal">
      <input type="checkbox" name={name} value={p.id} defaultChecked={value.includes(p.id)} className="h-4 w-4" />
      {p.name}
    </label>
  );
  return (
    <div className={`space-y-1 ${compact ? "max-w-xs" : ""}`} role="group" aria-label="Who">
      <div className="flex flex-wrap gap-x-4 gap-y-1">{onJob.map(box)}</div>
      {others.length > 0 && (
        <details open={others.some((p) => value.includes(p.id))}>
          <summary className="cursor-pointer text-xs text-muted">Other crew ({others.length})</summary>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">{others.map(box)}</div>
        </details>
      )}
      {!compact && <p className="text-xs font-normal text-muted">{jobCrew.length ? "Crew on this job first. " : ""}Tick none for anyone on the job.</p>}
    </div>
  );
}

/**
 * The crew's instructions: the job's checklist, in the same order and with the same numbers as the
 * Gantt chart, grouped by day. Everyone on the job ticks items off; the office or the job's
 * manager (canEdit) adds, edits and removes items and sets when (date and time) and who.
 */
export function JobChecklist({
  jobId,
  list,
  canEdit,
  people,
  staff,
  meStaffIds = [],
  jobCrew = [],
  hours,
}: {
  jobId: string;
  list: ChecklistItem[];
  canEdit: boolean;
  people: Map<string, string>; // user id → name (who ticked it)
  staff: Pick<StaffMember, "id" | "name">[];
  meStaffIds?: string[];
  jobCrew?: string[]; // crew booked on the job, listed first when picking who
  hours?: { needed: number; booked: number; editHref?: string } | null; // crew hours estimated vs assigned
}) {
  const { done, total } = checklistProgress(list);
  const rows = planOrder(list).map((i, k) => ({ i, n: k + 1 }));
  const who = new Map(staff.map((s) => [s.id, s.name]));
  const groupOf = (i: ChecklistItem) => (i.startDate ? i.startDate : i.position < 0 ? "first" : "none");
  const groups = [...new Set(rows.map((r) => groupOf(r.i)))];
  const title = (g: string) => (g === "first" ? "Before you start" : g === "none" ? "No date yet" : dayName(g));
  return (
    <div className="space-y-4">
      {hours && hours.booked > hours.needed && (
        <div role="alert" className="rounded-lg border border-bad bg-bad/10 p-3 text-sm text-bad">
          <b>Over the estimate:</b> {hours.booked} crew hours are assigned to this job, but the work is estimated at {hours.needed} h ({Math.round((hours.booked - hours.needed) * 10) / 10} h over).{" "}
          {hours.editHref ? <a className="underline" href={hours.editHref}>Change the hours or the estimate</a> : "Ask the job's manager to change the hours or the estimate."}
        </div>
      )}
      <div>
        <div className="flex items-center justify-between text-xs text-muted">
          <span>{done} of {total} done</span>
          {total > 0 && done === total && <span className="font-semibold text-good">All done ✓</span>}
        </div>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-bg">
          <div className="h-full rounded-full bg-good transition-all" style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }} />
        </div>
      </div>

      {groups.map((g) => {
        const these = rows.filter((r) => groupOf(r.i) === g);
        return (
          <div key={g}>
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{title(g)} · {these.filter((r) => r.i.doneAt).length}/{these.length}</div>
            <ul className="space-y-1.5">
              {these.map(({ i, n }) => {
                const crew = crewOf(i);
                const mine = crew.some((id) => meStaffIds.includes(id));
                const names = crew.map((id) => `${who.get(id) ?? "Someone"}${meStaffIds.includes(id) ? " (you)" : ""}`).join(", ");
                const when = whenText(i);
                return (
                  <li key={i.id} className={`rounded-lg border px-2.5 py-2 ${i.doneAt ? "border-line bg-bg/60" : mine ? "border-accent/50 bg-accent/5" : "border-line"}`}>
                    <div className="flex items-start gap-2.5">
                      <form action={toggleItem.bind(null, jobId, i.id)} className="pt-0.5">
                        <button
                          className={`flex h-6 w-6 items-center justify-center rounded-md border-2 text-sm font-bold ${i.doneAt ? "border-good bg-good text-white" : "border-line bg-panel hover:border-good"}`}
                          aria-label={i.doneAt ? `Mark "${i.label}" not done` : `Mark "${i.label}" done`}
                          title={i.doneAt ? "Mark not done" : "Mark done"}
                        >
                          {i.doneAt ? "✓" : ""}
                        </button>
                      </form>
                      <div className="min-w-0 flex-1">
                        <div className={i.doneAt ? "text-muted line-through" : "font-medium"}>
                          <span className="mr-1.5 font-mono text-xs text-muted">{n}.</span>
                          {i.label}
                        </div>
                        {i.detail && <div className="mt-0.5 whitespace-pre-wrap rounded bg-amber-500/10 px-1.5 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-200">{i.detail}</div>}
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm">
                          <span className="font-semibold">🕘 {when || "Any time"}</span>
                          <span className={crew.length ? "font-semibold" : "text-muted"}>👷 {crew.length ? names : "Anyone on the job"}</span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                          <span className="flex items-center gap-1"><span className={`h-2 w-2 rounded-sm ${SECTION_COLORS[i.section] ?? "bg-gray-500"}`} />{i.section}</span>
                          {i.doneAt && <span>✓ {i.doneById ? people.get(i.doneById) ?? "Someone" : "Done"}, {i.doneAt.toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span>}
                          {i.note && <span className="italic">“{i.note}”</span>}
                        </div>
                      </div>
                    </div>
                    {canEdit && (
                      <details className="mt-1.5 pl-8 text-xs">
                        <summary className="cursor-pointer text-accent">Edit</summary>
                        <ActionForm action={updateItem.bind(null, jobId, i.id)} submit="Save" className="mt-2 grid gap-2 sm:grid-cols-2">
                          <label className="field sm:col-span-2">What<input name="label" className="input" defaultValue={i.label} maxLength={300} required /></label>
                          <label className="field sm:col-span-2">Specifics (colour, wall, product…)<textarea name="detail" className="input" rows={2} defaultValue={i.detail ?? ""} maxLength={1000} /></label>
                          <label className="field">Section
                            <select name="section" className="input" defaultValue={i.section}>{SECTIONS.map((x) => <option key={x}>{x}</option>)}</select>
                          </label>
                          <div className="field sm:col-span-2">Who<WhoPick name="assigneeIds" value={crew} staff={staff} jobCrew={jobCrew} /></div>
                          <div className="field">From
                            <div className="flex gap-1"><input type="date" name="startDate" className="input" defaultValue={i.startDate ?? ""} aria-label="Start date" /><TimeSelect name="startTime" value={i.startTime} label="Start time" /></div>
                          </div>
                          <div className="field">To
                            <div className="flex gap-1"><input type="date" name="dueDate" className="input" defaultValue={i.dueDate ?? ""} aria-label="End date" /><TimeSelect name="endTime" value={i.endTime} label="End time" /></div>
                          </div>
                        </ActionForm>
                        <form action={removeItem.bind(null, jobId, i.id)} className="mt-1"><button className="text-bad hover:underline">Remove item</button></form>
                      </details>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      {!list.length && <p className="text-sm text-muted">No checklist yet.</p>}

      {canEdit && list.length > 0 && <ChecklistTable jobId={jobId} list={list} staff={staff} jobCrew={jobCrew} />}

      {canEdit && (
        <details className="rounded-lg border border-dashed border-line p-3" open={!list.length}>
          <summary className="cursor-pointer text-sm font-semibold">+ Add to the checklist or write out the plan</summary>
          <ActionForm action={addItems.bind(null, jobId)} submit="Add" resetOnSuccess className="mt-3 grid gap-2 sm:grid-cols-2">
            <label className="field sm:col-span-2">What needs doing (one per line)
              <textarea name="label" className="input font-mono text-xs" rows={5} required maxLength={10000}
                placeholder={"Paint the north wall of the living room, 2 coats\nDay 1 9am-11am: Set up, confirm the colours with the customer\nDay 2-3: Cut in and roll walls\nDay 4 1pm-4pm: Trim, touch-ups, clean up"} />
              <span className="font-normal">Start a line with <b>Day 2:</b>, <b>Day 2-3:</b> or <b>Day 1 9am-11am:</b> to put it on those days and times of the job (day 1 = the job&apos;s start date).</span>
            </label>
            <label className="field sm:col-span-2">Specifics, for a single item (colour, wall, product…)<input name="detail" className="input" maxLength={1000} placeholder="e.g. Benjamin Moore Hale Navy HC-154, eggshell – north wall only" /></label>
            <label className="field">Section
              <select name="section" className="input" defaultValue="Scope">{SECTIONS.map((x) => <option key={x}>{x}</option>)}</select>
            </label>
            <div className="field sm:col-span-2">Who (pick any number)<WhoPick name="assigneeIds" value={[]} staff={staff} jobCrew={jobCrew} /></div>
            <div className="field">From
              <div className="flex gap-1"><input type="date" name="startDate" className="input" aria-label="Start date" /><TimeSelect name="startTime" value={null} label="Start time" /></div>
            </div>
            <div className="field">To
              <div className="flex gap-1"><input type="date" name="dueDate" className="input" aria-label="End date" /><TimeSelect name="endTime" value={null} label="End time" /></div>
            </div>
          </ActionForm>
        </details>
      )}
    </div>
  );
}

/** The whole checklist as one editable table: what, section, from (date + time), to (date + time), who. */
function ChecklistTable({ jobId, list, staff, jobCrew }: { jobId: string; list: ChecklistItem[]; staff: Pick<StaffMember, "id" | "name">[]; jobCrew: string[] }) {
  const rows = planOrder(list);
  const blank = [0, 1, 2];
  const row = (p: string, i: Partial<ChecklistItem> | null, n: number | null) => (
    <tr key={p} className="border-t border-line align-top">
      <td className="px-1 py-1 text-right font-mono text-muted">{n ?? "+"}</td>
      <td className="px-1 py-1"><input name={p + "label"} className="input min-w-56" defaultValue={i?.label ?? ""} maxLength={300} placeholder={n ? "" : "New item"} aria-label="What" /></td>
      <td className="px-1 py-1">
        <select name={p + "section"} className="input" defaultValue={i?.section ?? "Scope"} aria-label="Section">{SECTIONS.map((x) => <option key={x}>{x}</option>)}</select>
      </td>
      <td className="px-1 py-1"><div className="flex gap-1"><input type="date" name={p + "startDate"} className="input" defaultValue={i?.startDate ?? ""} aria-label="Start date" /><TimeSelect name={p + "startTime"} value={i?.startTime ?? null} label="Start time" /></div></td>
      <td className="px-1 py-1"><div className="flex gap-1"><input type="date" name={p + "dueDate"} className="input" defaultValue={i?.dueDate ?? ""} aria-label="End date" /><TimeSelect name={p + "endTime"} value={i?.endTime ?? null} label="End time" /></div></td>
      <td className="px-1 py-1.5"><WhoPick name={p + "assigneeIds"} value={i ? crewOf(i as ChecklistItem) : []} staff={staff} jobCrew={jobCrew} compact /></td>
      <td className="px-1 py-1 text-center">{n ? <input type="checkbox" name={p + "remove"} aria-label="Remove" className="mt-2.5" /> : null}</td>
    </tr>
  );
  return (
    <details className="rounded-lg border border-line p-3" id="edit-list">
      <summary className="cursor-pointer text-sm font-semibold">Edit as a list (times and who for every item)</summary>
      <ActionForm action={saveList.bind(null, jobId)} submit="Save list" className="mt-3 space-y-2">
        <div className="max-w-full overflow-x-auto">
          <table className="min-w-max text-xs">
            <thead className="text-left text-muted">
              <tr><th className="px-1">#</th><th className="px-1">What</th><th className="px-1">Section</th><th className="px-1">From</th><th className="px-1">To</th><th className="px-1">Who</th><th className="px-1">Remove</th></tr>
            </thead>
            <tbody>
              {rows.map((i, k) => row(`l_${i.id}_`, i, k + 1))}
              {blank.map((k) => row(`n_${k}_`, null, null))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted">Times are in 30-minute steps. Leave a time blank for &ldquo;any time that day&rdquo;. Changed dates stop following the job&apos;s start date.</p>
      </ActionForm>
    </details>
  );
}
