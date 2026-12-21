"use client";

import { useEffect, useRef, useState } from "react";
import type { WalkField } from "@/db/schema";

export type QuestionSet = { key: string; name: string; services?: string[]; questions: WalkField[] };

/** The set whose name or service words appear in what the customer picked or typed. */
export const pickSet = (sets: QuestionSet[], text: string) => {
  const t = text.toLowerCase();
  if (!t.trim()) return undefined;
  return sets.find((s) => t.includes(s.name.toLowerCase())) ?? sets.find((s) => (s.services ?? []).some((w) => w && t.includes(w.toLowerCase())));
};

/**
 * The owner's "ask the customer up front" walkthrough questions, on a quote request form. With several kinds
 * of job (interior and exterior painting), the customer's service choice picks the set, and they can change it.
 * Fields are named job_<key>; ticked options share a name (the form readers join them with "|"); the kind is
 * sent as jobkind. All optional.
 */
export function JobQuestions({ sets, className = "" }: { sets: QuestionSet[]; className?: string }) {
  const ref = useRef<HTMLFieldSetElement>(null);
  const [kind, setKind] = useState(sets[0]?.key ?? "");
  const [touched, setTouched] = useState(false);

  // Follow the service the customer picks (until they choose the kind themselves).
  useEffect(() => {
    const form = ref.current?.form;
    if (!form || sets.length < 2 || touched) return;
    const on = (e: Event) => {
      const el = e.target as HTMLInputElement;
      if (el.name !== "service" && el.name !== "message") return;
      const text = ["service", "message"].map((n) => (form.elements.namedItem(n) as HTMLInputElement | null)?.value ?? "").join(" ");
      const hit = pickSet(sets, text);
      if (hit) setKind(hit.key);
    };
    form.addEventListener("change", on);
    return () => form.removeEventListener("change", on);
  }, [sets, touched]);

  const set = sets.find((s) => s.key === kind) ?? sets[0];
  if (!set) return null;
  return (
    <fieldset ref={ref} className={`grid gap-3 sm:grid-cols-2 ${className}`} data-job-questions={set.key}>
      <legend className="mb-1 text-sm font-semibold">About the job <span className="font-normal text-muted">(optional, helps us quote)</span></legend>
      {sets.length > 1 ? (
        <label className="field sm:col-span-2">Kind of job
          <select className="input" name="jobkind" value={set.key} onChange={(e) => { setKind(e.target.value); setTouched(true); }} data-job-kind>
            {sets.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
          </select>
        </label>
      ) : <input type="hidden" name="jobkind" value={set.key} />}
      {set.questions.map((q) => {
        const name = `job_${q.key}`;
        const k = `${set.key}-${q.key}`;
        if (q.kind === "multi")
          return (
            <div key={k} className="field sm:col-span-2">
              <span>{q.label}</span>
              <div className="flex flex-wrap gap-x-4 gap-y-1 font-normal">
                {(q.options ?? []).map((o) => <label key={o} className="flex items-center gap-1.5"><input type="checkbox" name={name} value={o} />{o}</label>)}
              </div>
            </div>
          );
        if (q.kind === "yes") return <label key={k} className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name={name} value="yes" />{q.label}</label>;
        if (q.kind === "choice")
          return (
            <label key={k} className="field">{q.label}
              <select className="input" name={name} defaultValue=""><option value="">Choose one</option>{(q.options ?? []).map((o) => <option key={o}>{o}</option>)}</select>
            </label>
          );
        return (
          <label key={k} className="field">{q.label}{q.kind === "number" && q.unit ? ` (${q.unit}, if you know)` : ""}
            <input className="input" name={name} type={q.kind === "number" ? "number" : "text"} min={0} step="any" maxLength={300} placeholder={q.hint} />
          </label>
        );
      })}
    </fieldset>
  );
}
