"use client";

import { useState } from "react";
import type { WalkField, WalkTemplate } from "@/db/schema";

type Row = { key: string; label: string; kind: WalkField["kind"]; unit: string; options: string; quote: boolean; hint: string; ask: boolean; hoursPer: string; materialCost: string; yesFactor: string; factorMaterials: boolean };
type Tpl = { areaHint: string; tasks: string; standard: boolean; rows: Row[] };

const n = (v?: number) => (v == null ? "" : String(v));
// Options with their adjusters: "Good, Minor patching ×1.15, Major repairs ×1.4".
const optionsText = (f: WalkField) => (f.options ?? []).map((o) => (f.factors?.[o] && f.factors[o] !== 1 ? `${o} ×${f.factors[o]}` : o)).join(", ");
const toRow = (f: WalkField): Row => ({
  key: f.key, label: f.label, kind: f.kind, unit: f.unit ?? "", options: optionsText(f), quote: Boolean(f.quote), hint: f.hint ?? "", ask: Boolean(f.ask),
  hoursPer: n(f.hoursPer), materialCost: n(f.materialCost), yesFactor: n(f.factors?.Yes), factorMaterials: Boolean(f.factorMaterials),
});
const toTpl = (t: WalkTemplate): Tpl => ({ areaHint: t.areaHint ?? "", tasks: t.tasks.join("\n"), standard: Boolean(t.standard), rows: t.fields.map(toRow) });
const blankRow = (): Row => ({ key: "", label: "", kind: "number", unit: "sq ft", options: "", quote: true, hint: "", ask: false, hoursPer: "", materialCost: "", yesFactor: "", factorMaterials: false });

/**
 * The owner's walkthrough (one per business): the questions asked and measured in every area, labour hours and
 * material cost per unit for quote measurements, adjusters on condition answers, and whether jobs are standard
 * (quoted from the customer's answers). Sent as JSON in "walkthrough".
 */
export function WalkSetupEditor({ initial, kinds }: { initial: WalkTemplate; kinds: [WalkField["kind"], string][] }) {
  const [cur, setCur] = useState<Tpl>(() => toTpl(initial));
  const setT = (p: Partial<Tpl>) => setCur((x) => ({ ...x, ...p }));
  const setRows = (f: (rows: Row[]) => Row[]) => setCur((x) => ({ ...x, rows: f(x.rows) }));
  const set = (i: number, r: Partial<Row>) => setRows((xs) => xs.map((x, k) => (k === i ? { ...x, ...r } : x)));
  const move = (i: number, d: number) => setRows((xs) => { const j = i + d; if (j < 0 || j >= xs.length) return xs; const c = [...xs]; [c[i], c[j]] = [c[j], c[i]]; return c; });
  return (
    <div className="space-y-3" data-walk-editor>
      <input type="hidden" name="walkthrough" value={JSON.stringify({ areaHint: cur.areaHint, tasks: cur.tasks, standard: cur.standard, fields: cur.rows })} />
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="field">What an area is called<input className="input" value={cur.areaHint} onChange={(e) => setT({ areaHint: e.target.value })} maxLength={120} placeholder="Room, e.g. Kitchen, Main bedroom" /></label>
            <label className="field">Quick-pick tasks, one per line<textarea className="input font-normal" rows={3} value={cur.tasks} onChange={(e) => setT({ tasks: e.target.value })} /></label>
          </div>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={cur.standard} onChange={(e) => setT({ standard: e.target.checked })} data-walk-standard />
            <span><b>Standard jobs: quote without a walkthrough.</b> <span className="text-muted">When the customer answers the first &ldquo;ask up front&rdquo; quote measurement (e.g. home size), the request can go straight to a quote on these rates. Good for house cleaning, lawn care, window washing.</span></span>
          </label>
          <div className="space-y-2">
            <div className="text-sm font-medium">Questions for each area</div>
            {cur.rows.map((r, i) => (
              <div key={i} className="grid gap-1.5 rounded-lg border border-line p-2 sm:grid-cols-[1.3fr_10rem_1.6fr_auto]" data-walk-row>
                <input className="input" value={r.label} onChange={(e) => set(i, { label: e.target.value })} placeholder="Question, e.g. Wall area" maxLength={80} aria-label="Question" />
                <select className="input" value={r.kind} onChange={(e) => set(i, { kind: e.target.value as Row["kind"] })} aria-label="Answer type">
                  {kinds.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
                {r.kind === "number" ? (
                  <div className="flex items-center gap-2">
                    <input className="input w-28" value={r.unit} onChange={(e) => set(i, { unit: e.target.value })} placeholder="unit (sq ft)" maxLength={20} aria-label="Unit" />
                    <label className="flex items-center gap-1 text-xs" title="Each area's answer becomes a quote line: labour hours and materials"><input type="checkbox" checked={r.quote} onChange={(e) => set(i, { quote: e.target.checked })} /> Quote line</label>
                  </div>
                ) : r.kind === "choice" || r.kind === "multi" ? (
                  <input className="input" value={r.options} onChange={(e) => set(i, { options: e.target.value })} placeholder={r.kind === "choice" ? "Options, comma separated: Good, Minor patching ×1.15, Major repairs ×1.4" : "Options, comma separated"} maxLength={800} aria-label="Options" data-walk-options />
                ) : r.kind === "yes" ? (
                  <label className="flex items-center gap-1.5 text-xs">If yes, labour ×<input className="input w-20" inputMode="decimal" value={r.yesFactor} onChange={(e) => set(i, { yesFactor: e.target.value })} placeholder="1.2" aria-label="Adjuster when yes" /></label>
                ) : (
                  <input className="input" value={r.hint} onChange={(e) => set(i, { hint: e.target.value })} placeholder="Hint for the worker (optional)" maxLength={120} aria-label="Hint" />
                )}
                <div className="flex items-center gap-1 text-muted">
                  <button type="button" className="px-1 hover:text-ink" title="Move up" onClick={() => move(i, -1)}>↑</button>
                  <button type="button" className="px-1 hover:text-ink" title="Move down" onClick={() => move(i, 1)}>↓</button>
                  <button type="button" className="px-1 hover:text-bad" title="Remove" onClick={() => setRows((xs) => xs.filter((_, k) => k !== i))}>✕</button>
                </div>
                {r.kind === "number" && r.quote && (
                  <div className="flex flex-wrap items-center gap-3 text-xs sm:col-span-4" data-walk-rates>
                    <label className="flex items-center gap-1.5">Labour hours per {r.unit || "unit"}<input className="input w-24" inputMode="decimal" value={r.hoursPer} onChange={(e) => set(i, { hoursPer: e.target.value })} placeholder="0.01" aria-label="Hours per unit" data-walk-hours /></label>
                    <label className="flex items-center gap-1.5">Material cost per {r.unit || "unit"} $<input className="input w-24" inputMode="decimal" value={r.materialCost} onChange={(e) => set(i, { materialCost: e.target.value })} placeholder="0.30" aria-label="Material cost per unit" data-walk-material /></label>
                    {r.hoursPer && Number(r.hoursPer) > 0 && <span className="text-muted">≈ {Math.round(1 / Number(r.hoursPer)).toLocaleString()} {r.unit || "units"} per worker-hour</span>}
                  </div>
                )}
                {(r.kind === "choice" && /[×x*]\s*\d/.test(r.options)) || (r.kind === "yes" && r.yesFactor) ? (
                  <label className="flex items-center gap-1.5 text-xs sm:col-span-4"><input type="checkbox" checked={r.factorMaterials} onChange={(e) => set(i, { factorMaterials: e.target.checked })} /> The adjuster scales materials too (e.g. an extra coat, thicker concrete)</label>
                ) : null}
                <label className="flex items-center gap-1.5 text-xs sm:col-span-4" title="Asked on your website quote form and by the AI assistant in chats and texts; their answer starts the job description"><input type="checkbox" checked={r.ask} onChange={(e) => set(i, { ask: e.target.checked })} data-walk-ask /> Ask the customer up front (quote form and AI assistant)</label>
                {r.kind === "number" && <input className="input sm:col-span-4" value={r.hint} onChange={(e) => set(i, { hint: e.target.value })} placeholder="Hint for the worker, e.g. Perimeter × height, less big openings (optional)" maxLength={120} aria-label="Hint" />}
              </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button type="button" className="btn-ghost text-sm" onClick={() => setRows((xs) => [...xs, blankRow()])} data-walk-add>+ Add question</button>
            </div>
          </div>
        </div>
    </div>
  );
}
