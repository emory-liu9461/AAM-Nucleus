import type { ChecklistItem, StaffMember } from "@/db/schema";
import { ActionForm } from "@/components/ActionForm";
import { addItems, removeItem, toggleItem, updateItem } from "@/app/checklist-actions";
import { SECTIONS, checklistProgress } from "@/lib/checklist";
import { fmtYmd } from "@/lib/calendar";

const span = (a: string | null, z: string | null) =>
  !a ? "" : !z || z === a ? fmtYmd(a, { weekday: "short", month: "short", day: "numeric" }) : `${fmtYmd(a, { month: "short", day: "numeric" })} – ${fmtYmd(z, { month: "short", day: "numeric" })}`;

/**
 * The crew's checklist for a job, by section. Everyone on the job ticks items off; the office
 * (canEdit) adds, edits and removes them and sets when and who.
 */
export function JobChecklist({
  jobId,
  list,
  canEdit,
  people,
  staff,
  meStaffIds = [],
}: {
  jobId: string;
  list: ChecklistItem[];
  canEdit: boolean;
  people: Map<string, string>; // user id → name (who ticked it)
  staff: Pick<StaffMember, "id" | "name">[];
  meStaffIds?: string[];
}) {
  const { done, total } = checklistProgress(list);
  const sections = [...SECTIONS, ...new Set(list.map((i) => i.section).filter((s) => !(SECTIONS as readonly string[]).includes(s)))];
  const who = new Map(staff.map((s) => [s.id, s.name]));
  return (
    <div className="space-y-4">
      <div>
        <div className="flex items-center justify-between text-xs text-muted">
          <span>{done} of {total} done</span>
          {total > 0 && done === total && <span className="font-semibold text-good">All done ✓</span>}
        </div>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-bg">
          <div className="h-full rounded-full bg-good transition-all" style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }} />
        </div>
      </div>

      {sections.map((s) => {
        const rows = list.filter((i) => i.section === s);
        if (!rows.length) return null;
        return (
          <div key={s}>
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{s} · {rows.filter((r) => r.doneAt).length}/{rows.length}</div>
            <ul className="space-y-1.5">
              {rows.map((i) => {
                const mine = i.assigneeId && meStaffIds.includes(i.assigneeId);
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
                        <div className={i.doneAt ? "text-muted line-through" : "font-medium"}>{i.label}</div>
                        {i.detail && <div className="mt-0.5 whitespace-pre-wrap rounded bg-amber-500/10 px-1.5 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-200">{i.detail}</div>}
                        <div className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted">
                          {i.startDate && <span>📅 {span(i.startDate, i.dueDate)}</span>}
                          {i.assigneeId && <span>👷 {who.get(i.assigneeId) ?? "Someone"}{mine ? " (you)" : ""}</span>}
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
                          <label className="field">Who
                            <select name="assigneeId" className="input" defaultValue={i.assigneeId ?? ""}>
                              <option value="">Anyone on the job</option>
                              {staff.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                            </select>
                          </label>
                          <label className="field">Start<input type="date" name="startDate" className="input" defaultValue={i.startDate ?? ""} /></label>
                          <label className="field">Due<input type="date" name="dueDate" className="input" defaultValue={i.dueDate ?? ""} /></label>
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

      {canEdit && (
        <details className="rounded-lg border border-dashed border-line p-3" open={!list.length}>
          <summary className="cursor-pointer text-sm font-semibold">+ Add to the checklist or write out the plan</summary>
          <ActionForm action={addItems.bind(null, jobId)} submit="Add" resetOnSuccess className="mt-3 grid gap-2 sm:grid-cols-2">
            <label className="field sm:col-span-2">What needs doing (one per line)
              <textarea name="label" className="input font-mono text-xs" rows={5} required maxLength={10000}
                placeholder={"Paint the north wall of the living room, 2 coats\nDay 1: Set up, tarps, mask trim\nDay 2-3: Cut in and roll walls\nDay 4: Trim, touch-ups, clean up"} />
              <span className="font-normal">Start a line with <b>Day 2:</b> or <b>Day 2-3:</b> to put it on those days of the job (day 1 = the job&apos;s start date).</span>
            </label>
            <label className="field sm:col-span-2">Specifics, for a single item (colour, wall, product…)<input name="detail" className="input" maxLength={1000} placeholder="e.g. Benjamin Moore Hale Navy HC-154, eggshell – north wall only" /></label>
            <label className="field">Section
              <select name="section" className="input" defaultValue="Scope">{SECTIONS.map((x) => <option key={x}>{x}</option>)}</select>
            </label>
            <label className="field">Who
              <select name="assigneeId" className="input" defaultValue="">
                <option value="">Anyone on the job</option>
                {staff.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label className="field">Start<input type="date" name="startDate" className="input" /></label>
            <label className="field">Due<input type="date" name="dueDate" className="input" /></label>
          </ActionForm>
        </details>
      )}
    </div>
  );
}
