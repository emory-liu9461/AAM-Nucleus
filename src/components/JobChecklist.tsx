import type { ChecklistItem, StaffMember } from "@/db/schema";
import { ActionForm } from "@/components/ActionForm";
import { OpenSignOff } from "./OpenSignOff";
import { SignOffForm } from "@/components/SignOffForm";
import { StepChecks } from "@/components/StepChecks";
import { fillHours, removeItem, saveList, sendBackItem, toggleItem, updateItem } from "@/app/checklist-actions";
import { HALF_HOURS, SECTIONS, SECTION_COLORS, checklistProgress, hm12, itemCrew, planGaps, planOrder } from "@/lib/checklist";
import { fmtYmd } from "@/lib/calendar";
import { itemKind, type CrewReply } from "@/lib/checklist-bookings";

type Person = Pick<StaffMember, "id" | "name"> & { color?: string | null };

/** Whether a person confirmed their upcoming days on this job. */
function ReplyChip({ r }: { r: CrewReply | undefined }) {
  if (!r || !r.days) return null;
  if (r.no.length) return <span className="rounded-full bg-bad/15 px-1.5 text-[11px] font-medium text-bad">✗ can&apos;t make {r.no.length} day{r.no.length === 1 ? "" : "s"}</span>;
  if (r.yes === r.days) return <span className="rounded-full bg-good/15 px-1.5 text-[11px] font-medium text-good">✓ confirmed</span>;
  return <span className="rounded-full border border-line px-1.5 text-[11px] font-medium text-muted">{r.yes ? `confirmed ${r.yes} of ${r.days} days` : "no reply yet"}</span>;
}

/** A crew member's name as a coloured tag. */
function CrewTag({ p, you }: { p: Person | undefined; you?: boolean }) {
  const c = p?.color || "#64748b";
  return (
    <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold" style={{ borderColor: c, background: `${c}1f` }}>
      <span className="h-2 w-2 rounded-full" style={{ background: c }} />
      {p?.name ?? "Someone"}{you ? " (you)" : ""}
    </span>
  );
}

/** Now, rounded to the nearest 30 minutes (the default finish time when signing off). */
const nearestHalfHour = () => new Date(Math.round(Date.now() / 1800000) * 1800000);

const h1 = (n: number) => `${Math.round(n * 10) / 10}`;

const dayName = (d: string) => fmtYmd(d, { weekday: "short", month: "short", day: "numeric" });

/** "9:00 AM – 11:00 AM", "Dec 21 8:30 AM – Dec 23 4:00 PM", "Dec 21 – 23"… */
export function whenText(i: Pick<ChecklistItem, "startDate" | "dueDate" | "startTime" | "endTime">, withDay = false) {
  if (!i.startDate) return "";
  const multi = !!i.dueDate && i.dueDate !== i.startDate;
  const a = [withDay || multi ? fmtYmd(i.startDate, { month: "short", day: "numeric" }) : "", hm12(i.startTime)].filter(Boolean).join(" ");
  const z = [multi ? fmtYmd(i.dueDate!, { month: "short", day: "numeric" }) : "", hm12(i.endTime)].filter(Boolean).join(" ");
  return z ? `${a} – ${z}` : a;
}

function TimeSelect({ name, value, label, className = "" }: { name: string; value: string | null; label: string; className?: string }) {
  return (
    <select name={name} className={`input ${className}`} defaultValue={value ?? ""} aria-label={label}>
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
      {!compact && <p className="text-xs font-normal text-muted">{jobCrew.length ? "Everyone on the job does every item: untick anyone who isn't part of this one." : "No crew picked on the job yet, so everyone is ticked: untick anyone who isn't part of this one."}</p>}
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
  workCrew = [],
  hours,
  perPerson = new Map(),
  replies,
  slug,
  tz = "America/Chicago",
  reviewer = false,
  locked = false,
  planning = false,
}: {
  jobId: string;
  locked?: boolean; // the task list isn't approved yet: nothing can be ticked off
  planning?: boolean; // before the job is scheduled: the editable list comes first and is the way in
  list: ChecklistItem[];
  canEdit: boolean;
  people: Map<string, string>; // user id → name (who ticked it)
  staff: Person[];
  meStaffIds?: string[];
  jobCrew?: string[]; // crew booked on the job, listed first when picking who
  workCrew?: string[]; // crew on the job's work: they do every item unless a manager unticks them
  hours?: { needed: number; booked: number; editHref?: string; fromQuote?: boolean } | null; // crew hours estimated vs assigned
  perPerson?: Map<string, number>; // crew hours booked per person on this job
  replies?: Map<string, CrewReply>; // how each person answered their upcoming days
  slug?: string; // for photo uploads when signing off
  tz?: string; // the business's time zone, for finish times
  reviewer?: boolean; // can check the work: send items back, complete the job
}) {
  const local = (d: Date) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
  };
  const finished = (d: Date) => d.toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const { done, total } = checklistProgress(list);
  const rows = planOrder(list).map((i, k) => ({ i, n: k + 1 }));
  const who = new Map(staff.map((s) => [s.id, s]));
  const onJob = staff.filter((p) => jobCrew.includes(p.id) || perPerson.has(p.id));
  const left = hours ? hours.needed - hours.booked : 0;
  const groupOf = (i: ChecklistItem) => (i.startDate ? i.startDate : i.position < 0 ? "first" : "none");
  const groups = [...new Set(rows.map((r) => groupOf(r.i)))];
  const title = (g: string) => (g === "first" ? "Before you start" : g === "none" ? "No date yet" : dayName(g));
  const table = canEdit ? <ChecklistTable jobId={jobId} list={list} staff={staff} jobCrew={jobCrew} workCrew={workCrew} planning={planning} /> : null;
  return (
    <div className="space-y-4">
      {hours && hours.booked > hours.needed && (
        <div role="alert" className="rounded-lg border border-bad bg-bad/10 p-3 text-sm text-bad">
          <b>Over the estimate:</b> {hours.booked} crew hours are assigned to this job, but the work is estimated at {hours.needed} h ({Math.round((hours.booked - hours.needed) * 10) / 10} h over).{" "}
          {hours.editHref ? <a className="underline" href={hours.editHref}>Change the hours or the estimate</a> : "Ask the job's manager to change the hours or the estimate."}
        </div>
      )}
      <div className="space-y-2 rounded-lg border border-line p-3" id="crew">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="text-sm font-semibold">👷 Crew on this job</div>
          {hours && (
            <span className={`text-sm font-semibold ${left < 0 ? "text-bad" : ""}`} data-tally>
              Assigned {h1(hours.booked)} of {h1(hours.needed)} crew hours{left >= 0.5 ? ` · ${h1(left)} h left` : left < 0 ? ` · ${h1(-left)} h over` : " · all assigned ✓"}
            </span>
          )}
        </div>
        {hours && (
          <div className="h-2 overflow-hidden rounded-full bg-bg">
            <div className={`h-full rounded-full ${left < 0 ? "bg-bad" : "bg-good"}`} style={{ width: `${Math.min(100, Math.round((hours.booked / (hours.needed || 1)) * 100))}%` }} />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {onJob.length ? onJob.map((p) => (
            <span key={p.id} className="inline-flex items-center gap-1.5">
              <CrewTag p={p} you={meStaffIds.includes(p.id)} />
              <span className="text-xs text-muted">{perPerson.get(p.id) ? `${h1(perPerson.get(p.id)!)} h` : "no hours yet"}</span>
              {replies && <ReplyChip r={replies.get(p.id)} />}
            </span>
          )) : <span className="text-sm text-muted">Nobody yet. Tick crew on the items below (with a time) to book them.</span>}
        </div>
        {replies && onJob.some((p) => replies.get(p.id)?.no.length) && (
          <ul className="space-y-0.5 rounded-md border border-bad/40 bg-bad/5 p-2 text-xs" role="alert">
            {onJob.flatMap((p) => (replies.get(p.id)?.no ?? []).map((n) => (
              <li key={p.id + n.day}>⚠️ <b>{p.name}</b> can&apos;t make it on {dayName(n.day)}{n.note ? `: ${n.note}` : ""}. Pick someone else on that day&apos;s items.</li>
            )))}
          </ul>
        )}
        {canEdit && hours && staff.length > 0 && (
          <details id="fill">
            <summary className="cursor-pointer text-sm font-semibold text-accent">{left >= 0.5 ? `Fill the remaining ${h1(left)} hours` : "Add more work days"}</summary>
            <ActionForm action={fillHours.bind(null, jobId)} submit="Add work days to the checklist" pendingText="Planning…" className="mt-2 flex flex-wrap items-end gap-3 text-xs">
              <WhoPick name="who" value={onJob.map((p) => p.id).slice(0, 2)} staff={staff} jobCrew={jobCrew} compact />
              <label className="field">Start each day
                <select name="start" className="input" defaultValue="08:00">{HALF_HOURS.filter((t) => t >= "06:00" && t <= "18:00").map((t) => <option key={t} value={t}>{hm12(t)}</option>)}</select>
              </label>
              <label className="field">Hours a day<input name="perDay" type="number" className="input w-20" min={0.5} max={14} step={0.5} defaultValue={8} /></label>
              <label className="flex items-center gap-1.5 pb-2"><input type="checkbox" name="skipWeekends" defaultChecked />Skip weekends</label>
              <label className="flex items-center gap-1.5 pb-2"><input type="checkbox" name="travel" defaultChecked />Prep and travel before each day</label>
            </ActionForm>
            <p className="mt-1 text-xs text-muted">Adds a &ldquo;Work&rdquo; item per day on the free days between the job&apos;s dates, which books those people. Edit or remove them like any item.</p>
          </details>
        )}
      </div>

      <div>
        <div className="flex items-center justify-between text-xs text-muted">
          <span>{done} of {total} done</span>
          {total > 0 && done === total && <span className="font-semibold text-good">All done ✓</span>}
        </div>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-bg">
          <div className="h-full rounded-full bg-good transition-all" style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }} />
        </div>
      </div>

      {(() => { const byDay = (<>
      {groups.map((g) => {
        const these = rows.filter((r) => groupOf(r.i) === g);
        return (
          <div key={g}>
            <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{title(g)} · {these.filter((r) => r.i.doneAt).length}/{these.length}</div>
            <ul className="space-y-1.5">
              {these.map(({ i, n }) => {
                const crew = itemCrew(i, workCrew);
                const left = workCrew.filter((id) => !crew.includes(id));
                const mine = crew.some((id) => meStaffIds.includes(id));
                const when = whenText(i);
                return (
                  <li key={i.id} className={`rounded-lg border px-2.5 py-2 ${i.doneAt ? "border-line bg-bg/60" : mine ? "border-accent/50 bg-accent/5" : "border-line"}`}>
                    <div className="flex items-start gap-2.5">
                      {locked && !i.doneAt ? (
                        <div className="pt-0.5"><span className="flex h-6 w-6 items-center justify-center rounded-md border-2 border-dashed border-line text-xs text-muted" title="Approve the task list first" data-locked>🔒</span></div>
                      ) : slug && !i.doneAt ? (
                        <div className="pt-0.5"><OpenSignOff itemId={i.id} label={i.label} /></div>
                      ) : (
                      <form action={toggleItem.bind(null, jobId, i.id)} className="pt-0.5">
                          <button
                            className={`flex h-6 w-6 items-center justify-center rounded-md border-2 text-sm font-bold ${i.doneAt ? "border-good bg-good text-white" : "border-line bg-panel hover:border-good"}`}
                            aria-label={i.doneAt ? `Mark "${i.label}" not done` : `Mark "${i.label}" done`}
                            title={i.doneAt ? "Mark not done" : "Mark done"}
                          >
                            {i.doneAt ? "✓" : ""}
                          </button>
                        </form>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className={i.doneAt ? "text-muted line-through" : "font-medium"}>
                          <span className="mr-1.5 font-mono text-xs text-muted">{n}.</span>
                          {i.label}
                        </div>
                        {i.detail && <div className="mt-0.5 whitespace-pre-wrap rounded bg-amber-500/10 px-1.5 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-200">{i.detail}</div>}
                        {(i.steps ?? []).length > 0 && (slug && !i.doneAt && !locked
                          ? <StepChecks itemId={i.id} steps={i.steps} />
                          : (
                            <ul className="mt-1 space-y-0.5 text-xs text-muted" data-steps={i.id}>
                              {i.steps.map((s, k) => <li key={k} className="flex items-start gap-1.5"><span className={i.doneAt ? "text-good" : ""}>{i.doneAt ? "✓" : "○"}</span><span>{s}</span></li>)}
                            </ul>
                          ))}
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm">
                          <span className="font-semibold">🕘 {when || "Any time"}</span>
                          {crew.length ? (
                            <span className="flex flex-wrap items-center gap-1" data-crew={crew.length}>
                              {crew.map((id) => <CrewTag key={id} p={who.get(id)} you={meStaffIds.includes(id)} />)}
                              {left.length > 0 && <span className="text-xs text-muted" data-not-on>· not {left.map((id) => who.get(id)?.name ?? "someone").join(", ")}</span>}
                            </span>
                          ) : <span className="text-muted" data-crew={0}>👷 {workCrew.length ? "Nobody ticked" : "Anyone on the job"}</span>}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                          <span className="flex items-center gap-1"><span className={`h-2 w-2 rounded-sm ${SECTION_COLORS[i.section] ?? "bg-gray-500"}`} />{i.section}</span>
                          {i.doneAt && <span className="font-medium text-good" data-signed>✓ Signed off{i.doneById ? ` by ${people.get(i.doneById) ?? "someone"}` : ""} · finished {finished(i.doneAt)}</span>}
                          {i.note && <span className="italic">“{i.note}”</span>}
                        </div>
                        {i.returnedAt && !i.doneAt && (
                          <div className="mt-1 rounded-md border border-bad/40 bg-bad/5 px-2 py-1 text-xs text-bad" data-returned>↩️ Sent back{i.returnedById && people.get(i.returnedById) ? ` by ${people.get(i.returnedById)}` : ""}: {i.returnedNote}</div>
                        )}
                        {reviewer && i.doneAt && (
                          <details className="mt-1 text-xs">
                            <summary className="cursor-pointer font-medium text-bad">↩️ Send back</summary>
                            <ActionForm action={sendBackItem.bind(null, jobId, i.id)} submit="Send back to the crew" pendingText="Sending…" className="mt-1 space-y-1">
                              <input className="input w-full min-w-0" name="why" required maxLength={500} placeholder="What needs fixing? e.g. Paint drips under the window" aria-label="What needs fixing" />
                            </ActionForm>
                          </details>
                        )}
                        {(i.photoIds ?? []).length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {i.photoIds.map((p) => (
                              <a key={p} href={`/api/job-photos/${p}`} target="_blank" rel="noreferrer">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={`/api/job-photos/${p}`} alt={`Photo: ${i.label}`} className="h-16 w-16 rounded-md object-cover" loading="lazy" />
                              </a>
                            ))}
                          </div>
                        )}
                        {itemKind(i) === "materials" && <a href="#materials" className="mr-3 mt-1 inline-block text-xs font-medium text-accent hover:underline" data-materials-link>🛒 Materials list</a>}
                        {slug && itemKind(i) === "materials" && <a href="#receipts" className="mt-1 inline-block text-xs font-medium text-accent hover:underline">🧾 Add the receipt for this pickup</a>}
                        {slug && !(locked && !i.doneAt) && (
                          <details className="mt-1 text-xs" id={`signoff-${i.id}`} data-signoff={i.id}>
                            <summary className="cursor-pointer font-medium text-accent">{i.doneAt ? "Add photos or change the finish time" : "☑️ Check off: 📷 picture · 📝 note · 🕘 time"}</summary>
                            <SignOffForm slug={slug} jobId={jobId} itemId={i.id} label={i.label} at={local(i.doneAt ?? nearestHalfHour())} done={Boolean(i.doneAt)} />
                          </details>
                        )}
                      </div>
                    </div>
                    {canEdit && (
                      <details className="mt-1.5 pl-8 text-xs">
                        <summary className="cursor-pointer text-accent">Edit</summary>
                        <ActionForm action={updateItem.bind(null, jobId, i.id)} submit="Save" className="mt-2 grid gap-2 sm:grid-cols-2">
                          <label className="field sm:col-span-2">What<input name="label" className="input" defaultValue={i.label} maxLength={300} required /></label>
                          <label className="field sm:col-span-2">Specifics (colour, wall, product…)<textarea name="detail" className="input" rows={2} defaultValue={i.detail ?? ""} maxLength={1000} /></label>
                          <label className="field sm:col-span-2">Steps (one per line: the crew ticks them all before checking this off)<textarea name="steps" className="input" rows={Math.min(8, Math.max(3, (i.steps ?? []).length + 1))} defaultValue={(i.steps ?? []).join("\n")} maxLength={8000} /></label>
                          <label className="field">Section
                            <select name="section" className="input" defaultValue={i.section}>{SECTIONS.map((x) => <option key={x}>{x}</option>)}</select>
                          </label>
                          <div className="field sm:col-span-2">Who<WhoPick name="assigneeIds" value={crew.length || workCrew.length ? crew : staff.map((p) => p.id)} staff={staff} jobCrew={jobCrew} /></div>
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
      </>);
      return planning && canEdit && list.length > 0
        ? <details className="rounded-lg border border-line p-3" data-by-day><summary className="cursor-pointer text-sm font-semibold">See the list by day (what the crew will see)</summary><div className="mt-3 space-y-4">{byDay}</div></details>
        : byDay; })()}
      {!list.length && !planning && <p className="text-sm text-muted">No checklist yet.</p>}

      {!planning && table}

    </div>
  );
}

/** A short fingerprint of the saved list, so the table remounts with fresh values once it changes. */
function listKey(list: ChecklistItem[]) {
  const text = list.map((i) => [i.id, i.label, i.section, i.startDate, i.startTime, i.dueDate, i.endTime, i.detail, (i.steps ?? []).join("^"), (i.assigneeIds ?? []).join(".")].join("|")).join("~");
  let h = 5381;
  for (let k = 0; k < text.length; k++) h = ((h * 33) ^ text.charCodeAt(k)) >>> 0;
  return `${list.length}-${h.toString(36)}`;
}

/** The whole checklist as one editable table: what, section, dates (from over to), times (start over end), who, notes. */
export function ChecklistTable({ jobId, list, staff, jobCrew, workCrew, planning = false }: { jobId: string; list: ChecklistItem[]; staff: Pick<StaffMember, "id" | "name">[]; jobCrew: string[]; workCrew: string[]; planning?: boolean }) {
  const rows = planOrder(list);
  const blank = planning && !list.length ? [0, 1, 2, 3, 4, 5] : [0, 1, 2];
  const gaps = planGaps(list, workCrew);
  // No crew picked on the job yet: every task starts with everyone ticked, so you untick instead of ticking.
  const defaultCrew = workCrew.length ? workCrew : staff.map((p) => p.id);
  const row = (p: string, i: Partial<ChecklistItem> | null, n: number | null) => (
    <tr key={p} className={`border-t border-line align-top ${planning && i?.id && gaps.missing.includes(i.id) ? "bg-amber-500/10" : ""}`} data-missing={planning && i?.id && gaps.missing.includes(i.id) ? "" : undefined}>
      <td className="px-1 py-1 pt-3 text-right font-mono text-muted">{n ?? "+"}</td>
      <td className="px-1 py-1"><textarea name={p + "label"} className="input min-h-[3.25rem] w-full resize-y py-1.5 text-xs" rows={2} defaultValue={i?.label ?? ""} maxLength={300} placeholder={n ? "" : "New item"} aria-label="What" /></td>
      <td className="px-1 py-1">
        <select name={p + "section"} className="input w-full px-1.5 text-xs" defaultValue={i?.section ?? "Scope"} aria-label="Section">{SECTIONS.map((x) => <option key={x}>{x}</option>)}</select>
      </td>
      <td className="px-1 py-1" data-plan-dates><div className="space-y-1"><input type="date" name={p + "startDate"} className="input w-full px-1.5 text-xs" defaultValue={i?.startDate ?? ""} aria-label="Start date" title="From" /><input type="date" name={p + "dueDate"} className="input w-full px-1.5 text-xs" defaultValue={i?.dueDate ?? ""} aria-label="End date" title="To" /></div></td>
      <td className="px-1 py-1" data-plan-times><div className="space-y-1"><TimeSelect name={p + "startTime"} value={i?.startTime ?? null} label="Start time" className="w-full px-1.5 text-xs" /><TimeSelect name={p + "endTime"} value={i?.endTime ?? null} label="End time" className="w-full px-1.5 text-xs" /></div></td>
      <td className="px-1 py-1.5 [&_.flex-wrap]:flex-col [&_.flex-wrap]:gap-y-0.5"><WhoPick name={p + "assigneeIds"} value={itemCrew((i ?? {}) as ChecklistItem, defaultCrew)} staff={staff} jobCrew={jobCrew} compact /></td>
      <td className="px-1 py-1"><div className="space-y-1"><textarea name={p + "detail"} className="input min-h-[3.25rem] w-full resize-y py-1.5 text-xs" rows={2} defaultValue={i?.detail ?? ""} maxLength={1000} placeholder="Notes for the crew" aria-label="Notes" /><textarea name={p + "steps"} className="input min-h-[3.25rem] w-full resize-y py-1.5 text-xs" rows={Math.min(6, Math.max(2, (i?.steps ?? []).length))} defaultValue={(i?.steps ?? []).join("\n")} maxLength={8000} placeholder="Steps, one per line" aria-label="Steps" /></div></td>
      <td className="px-1 py-1 text-center">{n ? <input type="checkbox" name={p + "remove"} aria-label="Remove" className="mt-2.5" /> : null}</td>
    </tr>
  );
  return (
    <details className={`rounded-lg border p-3 ${planning ? "border-accent/50" : "border-line"}`} id="edit-list" open={planning} data-plan-list={planning ? "primary" : "secondary"}>
      <summary className="cursor-pointer text-sm font-semibold">{planning ? "📝 Plan the job: what, when and who for every item" : "Edit as a list (times and who for every item)"}</summary>
      {planning && (
        <p className="mt-2 text-xs" data-plan-gaps={gaps.missing.length}>
          {gaps.filled
            ? <span className="font-semibold text-good">✓ Every item has dates and crew. The timeline below is generated from this list.</span>
            : <><span className="font-semibold text-amber-600 dark:text-amber-400">{gaps.total ? `${gaps.missing.length} of ${gaps.total} items still need a date or crew` : "Add the job's tasks"}</span><span className="text-muted"> (highlighted). Fill in the dates, times and who for each one and save: the timeline is generated once they&apos;re all in.</span></>}
        </p>
      )}
      <ActionForm action={saveList.bind(null, jobId)} submit="Save list" className="mt-3 space-y-2">
        <div className="max-w-full overflow-x-auto">
          <table className="w-full min-w-[40rem] table-fixed text-xs lg:min-w-0" data-plan-table>
            <colgroup><col className="w-7" /><col /><col className="w-[6.75rem]" /><col className="w-32" /><col className="w-[6.75rem]" /><col className="w-28" /><col /><col className="w-14" /></colgroup>
            <thead className="text-left text-muted">
              <tr><th className="px-1">#</th><th className="px-1">What</th><th className="px-1">Section</th><th className="px-1 leading-tight">Dates<span className="block font-normal">from / to</span></th><th className="px-1 leading-tight">Times<span className="block font-normal">start / end</span></th><th className="px-1">Who</th><th className="px-1">Notes / steps</th><th className="px-1 text-center">Remove</th></tr>
            </thead>
            {/* Keyed by what's saved: after a save the rows come back in order of their start date and time
                (a new item moves to its place) and the blank rows are empty again. */}
            <tbody key={listKey(rows)}>
              {rows.map((i, k) => row(`l_${i.id}_`, i, k + 1))}
              {blank.map((k) => row(`n_${k}_`, null, null))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted">Times are in 30-minute steps. Leave a time blank for &ldquo;any time that day&rdquo;. Changed dates stop following the job&apos;s start date. Notes show to the crew under the item; steps are the list they tick through before checking it off.</p>
      </ActionForm>
    </details>
  );
}
