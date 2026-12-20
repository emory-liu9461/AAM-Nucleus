"use client";

import { useState } from "react";
import type { ScopeArea } from "@/lib/job-scope";
import type { WalkField } from "@/db/schema";

type Row = { task: string; qty: string; unit: string; notes: string };
type Val = string | boolean | string[];
type Area = { name: string; values: Record<string, Val>; tasks: Row[] };

const blankRow = (): Row => ({ task: "", qty: "", unit: "", notes: "" });
/** Turn saved measures back into editable answers (numbers from qty, ticks split on commas). */
function toValues(a: ScopeArea, fields: WalkField[]): Record<string, Val> {
  const out: Record<string, Val> = {};
  for (const m of a.measures ?? []) {
    const q = fields.find((x) => x.key === m.key);
    if (!q) continue;
    out[q.key] = q.kind === "number" ? String(m.qty ?? "") : q.kind === "yes" ? true : q.kind === "multi" ? m.value.split(", ") : m.value;
  }
  return out;
}
const toRows = (areas: ScopeArea[], fields: WalkField[]): Area[] =>
  areas.length
    ? areas.map((a) => ({ name: a.name, values: toValues(a, fields), tasks: a.tasks.length ? a.tasks.map((t) => ({ task: t.task, qty: t.qty ? String(t.qty) : "", unit: t.unit ?? "", notes: t.notes ?? "" })) : [blankRow()] }))
    : [{ name: "", values: {}, tasks: [blankRow()] }];

/** Areas of the job (rooms, sides of the house…) with their tasks and quantities. Sent as JSON in "areas". */
export function ScopeAreas({ initial, fields, ideas, units, areaHint, disabled = false }: { initial: ScopeArea[]; fields: WalkField[]; ideas: string[]; units: string[]; areaHint?: string; disabled?: boolean }) {
  const [areas, setAreas] = useState<Area[]>(() => toRows(initial, fields));
  const setVal = (i: number, k: string, v: Val) => setAreas((xs) => xs.map((x, n) => (n === i ? { ...x, values: { ...x.values, [k]: v } } : x)));
  const setArea = (i: number, a: Partial<Area>) => setAreas((xs) => xs.map((x, k) => (k === i ? { ...x, ...a } : x)));
  const setTask = (i: number, j: number, t: Partial<Row>) => setAreas((xs) => xs.map((x, k) => (k === i ? { ...x, tasks: x.tasks.map((r, m) => (m === j ? { ...r, ...t } : r)) } : x)));
  const listId = "scope-task-ideas";
  return (
    <div className="space-y-3" data-scope-areas>
      <input type="hidden" name="areas" value={JSON.stringify(areas.map((a) => ({ name: a.name, values: a.values, tasks: a.tasks })))} />
      <datalist id={listId}>{ideas.map((x) => <option key={x} value={x} />)}</datalist>
      {areas.map((a, i) => (
        <div key={i} className="space-y-2 rounded-lg border border-line p-2.5" data-scope-area={i}>
          <div className="flex items-center gap-2">
            <input className="input flex-1 font-medium" value={a.name} onChange={(e) => setArea(i, { name: e.target.value })} placeholder={areaHint || "Area, e.g. Living room, Front of house, Whole job"} maxLength={80} disabled={disabled} aria-label="Area" />
            {areas.length > 1 && !disabled && <button type="button" className="text-xs text-muted hover:text-bad" onClick={() => setAreas((xs) => xs.filter((_, k) => k !== i))}>Remove area</button>}
          </div>
          {fields.length > 0 && (
            <div className="grid gap-2 sm:grid-cols-2" data-walk-fields>
              {fields.map((q) => {
                const v = a.values[q.key];
                const id = `w-${i}-${q.key}`;
                if (q.kind === "yes")
                  return <label key={q.key} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v === true} onChange={(e) => setVal(i, q.key, e.target.checked)} disabled={disabled} data-walk-field={q.key} /> {q.label}</label>;
                if (q.kind === "multi") {
                  const picked = Array.isArray(v) ? v : [];
                  return (
                    <fieldset key={q.key} className="sm:col-span-2 text-sm" data-walk-field={q.key}>
                      <legend className="mb-1 text-xs font-medium text-muted">{q.label}</legend>
                      <div className="flex flex-wrap gap-1.5">
                        {(q.options ?? []).map((o) => (
                          <label key={o} className={`cursor-pointer rounded-full border px-2.5 py-1 text-xs ${picked.includes(o) ? "border-accent bg-accent/10 font-medium" : "border-line"}`}>
                            <input type="checkbox" className="sr-only" checked={picked.includes(o)} onChange={(e) => setVal(i, q.key, e.target.checked ? [...picked, o] : picked.filter((x) => x !== o))} disabled={disabled} />{o}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  );
                }
                return (
                  <label key={q.key} htmlFor={id} className="text-xs font-medium text-muted">
                    {q.label}{q.quote ? <span title="Becomes a line on the quote"> · quoted</span> : null}
                    {q.kind === "choice" ? (
                      <select id={id} className="input mt-0.5 font-normal text-ink" value={typeof v === "string" ? v : ""} onChange={(e) => setVal(i, q.key, e.target.value)} disabled={disabled} data-walk-field={q.key}>
                        <option value="">Choose…</option>
                        {(q.options ?? []).map((o) => <option key={o}>{o}</option>)}
                      </select>
                    ) : q.kind === "number" ? (
                      <div className="mt-0.5 flex items-center gap-1.5">
                        <input id={id} className="input font-normal text-ink" type="number" min={0} step="any" inputMode="decimal" value={typeof v === "string" ? v : ""} onChange={(e) => setVal(i, q.key, e.target.value)} placeholder={q.hint} disabled={disabled} data-walk-field={q.key} />
                        {q.unit && <span className="shrink-0 font-normal">{q.unit}</span>}
                      </div>
                    ) : (
                      <input id={id} className="input mt-0.5 font-normal text-ink" value={typeof v === "string" ? v : ""} onChange={(e) => setVal(i, q.key, e.target.value)} placeholder={q.hint} maxLength={300} disabled={disabled} data-walk-field={q.key} />
                    )}
                  </label>
                );
              })}
            </div>
          )}
          {fields.length > 0 && <div className="pt-1 text-xs font-medium text-muted">Other tasks in this area</div>}
          <div className="space-y-1.5">
            {a.tasks.map((t, j) => (
              <div key={j} className="grid grid-cols-[1fr_5rem_6.5rem_auto] gap-1.5 sm:grid-cols-[1.4fr_5rem_6.5rem_1fr_auto]" data-scope-task>
                <input className="input" list={listId} value={t.task} onChange={(e) => setTask(i, j, { task: e.target.value })} placeholder="Task, e.g. Paint walls" maxLength={200} disabled={disabled} aria-label="Task" />
                <input className="input" type="number" min={0} step="any" inputMode="decimal" value={t.qty} onChange={(e) => setTask(i, j, { qty: e.target.value })} placeholder="Qty" disabled={disabled} aria-label="Quantity" />
                <select className="input" value={t.unit} onChange={(e) => setTask(i, j, { unit: e.target.value })} disabled={disabled} aria-label="Unit">
                  <option value="">unit</option>
                  {units.map((u) => <option key={u}>{u}</option>)}
                </select>
                <input className="input col-span-3 sm:col-span-1" value={t.notes} onChange={(e) => setTask(i, j, { notes: e.target.value })} placeholder="Notes (colour, condition…)" maxLength={300} disabled={disabled} aria-label="Notes" />
                {!disabled && <button type="button" className="px-1 text-muted hover:text-bad" title="Remove task" onClick={() => setArea(i, { tasks: a.tasks.length > 1 ? a.tasks.filter((_, m) => m !== j) : [blankRow()] })}>✕</button>}
              </div>
            ))}
          </div>
          {!disabled && <button type="button" className="text-xs font-medium text-accent hover:underline" onClick={() => setArea(i, { tasks: [...a.tasks, blankRow()] })} data-add-task>+ Add task</button>}
        </div>
      ))}
      {!disabled && <button type="button" className="btn-ghost text-sm" onClick={() => setAreas((xs) => [...xs, { name: "", values: {}, tasks: [blankRow()] }])} data-add-area>+ Add area</button>}
    </div>
  );
}
