"use client";

import { useState } from "react";
import type { WalkField } from "@/db/schema";

type Row = { key: string; label: string; kind: WalkField["kind"]; unit: string; options: string; quote: boolean; hint: string; ask: boolean };
const toRow = (f: WalkField): Row => ({ key: f.key, label: f.label, kind: f.kind, unit: f.unit ?? "", options: (f.options ?? []).join(", "), quote: Boolean(f.quote), hint: f.hint ?? "", ask: Boolean(f.ask) });
const blank = (): Row => ({ key: "", label: "", kind: "number", unit: "sq ft", options: "", quote: true, hint: "", ask: false });

/** The owner's walkthrough questions: what to ask and measure in each area of a job. Sent as JSON in "fields". */
export function WalkSetupEditor({ initial, kinds }: { initial: WalkField[]; kinds: [WalkField["kind"], string][] }) {
  const [rows, setRows] = useState<Row[]>(() => initial.map(toRow));
  const set = (i: number, r: Partial<Row>) => setRows((xs) => xs.map((x, k) => (k === i ? { ...x, ...r } : x)));
  const move = (i: number, d: number) => setRows((xs) => { const j = i + d; if (j < 0 || j >= xs.length) return xs; const c = [...xs]; [c[i], c[j]] = [c[j], c[i]]; return c; });
  return (
    <div className="space-y-2" data-walk-editor>
      <input type="hidden" name="fields" value={JSON.stringify(rows.map((r) => ({ ...r, options: r.options })))} />
      {rows.map((r, i) => (
        <div key={i} className="grid gap-1.5 rounded-lg border border-line p-2 sm:grid-cols-[1.3fr_10rem_1.3fr_auto]" data-walk-row>
          <input className="input" value={r.label} onChange={(e) => set(i, { label: e.target.value })} placeholder="Question, e.g. Wall area" maxLength={80} aria-label="Question" />
          <select className="input" value={r.kind} onChange={(e) => set(i, { kind: e.target.value as Row["kind"] })} aria-label="Answer type">
            {kinds.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          {r.kind === "number" ? (
            <div className="flex items-center gap-2">
              <input className="input w-28" value={r.unit} onChange={(e) => set(i, { unit: e.target.value })} placeholder="unit (sq ft)" maxLength={20} aria-label="Unit" />
              <label className="flex items-center gap-1 text-xs" title="Each area's answer becomes a labour line on new quotes"><input type="checkbox" checked={r.quote} onChange={(e) => set(i, { quote: e.target.checked })} /> Quote line</label>
            </div>
          ) : r.kind === "choice" || r.kind === "multi" ? (
            <input className="input" value={r.options} onChange={(e) => set(i, { options: e.target.value })} placeholder="Options, comma separated" maxLength={600} aria-label="Options" />
          ) : (
            <input className="input" value={r.hint} onChange={(e) => set(i, { hint: e.target.value })} placeholder="Hint for the worker (optional)" maxLength={120} aria-label="Hint" />
          )}
          <div className="flex items-center gap-1 text-muted">
            <button type="button" className="px-1 hover:text-ink" title="Move up" onClick={() => move(i, -1)}>↑</button>
            <button type="button" className="px-1 hover:text-ink" title="Move down" onClick={() => move(i, 1)}>↓</button>
            <button type="button" className="px-1 hover:text-bad" title="Remove" onClick={() => setRows((xs) => xs.filter((_, k) => k !== i))}>✕</button>
          </div>
          <label className="flex items-center gap-1.5 text-xs sm:col-span-4" title="Asked on your website quote form and by the AI assistant in chats and texts; their answer starts the job description"><input type="checkbox" checked={r.ask} onChange={(e) => set(i, { ask: e.target.checked })} data-walk-ask /> Ask the customer up front (quote form and AI assistant)</label>
          {r.kind === "number" && <input className="input sm:col-span-4" value={r.hint} onChange={(e) => set(i, { hint: e.target.value })} placeholder="Hint for the worker, e.g. Perimeter × height, less big openings (optional)" maxLength={120} aria-label="Hint" />}
        </div>
      ))}
      <button type="button" className="btn-ghost text-sm" onClick={() => setRows((xs) => [...xs, blank()])} data-walk-add>+ Add question</button>
    </div>
  );
}
