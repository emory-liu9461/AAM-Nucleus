"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const mins = (t: string) => (t ? +t.slice(0, 2) * 60 + +t.slice(3) : NaN);
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const h1 = (n: number) => `${Math.round(n * 10) / 10}`;
const weekend = (d: string) => [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay());

/**
 * Inside the hours grid: a live tally of crew hours against what the job needs, and a helper that
 * spreads the remaining hours over the chosen crew and days inside the job's dates. It fills in
 * the grid's times; nothing is booked until "Save hours".
 */
export function HoursFill({
  needed,
  fromQuote,
  window,
  days,
  staff,
}: {
  needed: number | null;
  fromQuote: boolean;
  window: { from: string; to: string };
  days: string[];
  staff: { id: string; name: string }[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [booked, setBooked] = useState(0);
  const [msg, setMsg] = useState("");
  const [who, setWho] = useState<string[]>(() => staff.slice(0, 1).map((s) => s.id));
  const [start, setStart] = useState("08:00");
  const [perDay, setPerDay] = useState(8);
  const [skipWeekends, setSkipWeekends] = useState(true);

  const form = () => ref.current?.closest("form") ?? null;
  const sel = (f: HTMLFormElement, staffId: string, day: string, w: "from" | "to") => f.querySelector<HTMLSelectElement>(`select[name="h_${staffId}_${day}_${w}"]`);

  const tally = useCallback(() => {
    const f = form();
    if (!f) return;
    let total = 0;
    for (const s of f.querySelectorAll<HTMLSelectElement>('select[name^="h_"][name$="_from"]')) {
      const to = f.querySelector<HTMLSelectElement>(`select[name="${s.name.replace(/_from$/, "_to")}"]`);
      const m = mins(to?.value ?? "") - mins(s.value);
      if (m > 0) total += m;
    }
    setBooked(total / 60);
  }, []);

  useEffect(() => {
    const f = form();
    tally();
    f?.addEventListener("change", tally);
    return () => f?.removeEventListener("change", tally);
  }, [tally]);

  const fill = () => {
    const f = form();
    if (!f || !needed) return;
    let left = needed - booked;
    if (left <= 0) return setMsg("All the hours are already assigned.");
    if (!who.length) return setMsg("Pick who to assign.");
    const startM = mins(start);
    const cap = Math.min(perDay * 60, 22 * 60 - startM);
    const span = days.filter((d) => d >= window.from && d <= window.to && !(skipWeekends && weekend(d)));
    const placed: string[] = [];
    for (const d of span) {
      for (const id of who) {
        if (left < 0.5) break;
        const a = sel(f, id, d, "from");
        const z = sel(f, id, d, "to");
        if (!a || !z || a.value || z.value) continue; // already has hours that day
        const m = Math.min(cap, Math.floor(left * 2) * 30);
        if (m < 30) continue;
        a.value = hm(startM);
        z.value = hm(startM + m);
        left -= m / 60;
        placed.push(d);
      }
    }
    tally();
    const daysUsed = new Set(placed).size;
    setMsg(
      !placed.length
        ? "No free days left in the job's dates for them. Add crew, allow weekends or widen the dates."
        : `Filled ${daysUsed} day${daysUsed === 1 ? "" : "s"}.${left >= 0.5 ? ` ${h1(left)} h still don't fit: add crew, more hours a day, weekends or widen the dates.` : ""} Check the times, then press Save hours.`,
    );
  };

  const left = needed ? needed - booked : 0;
  const pct = needed ? Math.min(100, Math.round((booked / needed) * 100)) : 0;
  return (
    <div ref={ref} className="space-y-2 rounded-lg border border-line p-3 text-xs">
      {needed ? (
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-sm font-semibold" data-tally>
              Assigned {h1(booked)} of {h1(needed)} crew hours{left > 0 ? ` · ${h1(left)} h left` : left < 0 ? ` · ${h1(-left)} h over` : " · all assigned ✓"}
            </span>
            <span className="text-muted">{fromQuote ? "From the quote's labour" : "Set on this job"} · job dates {window.from} → {window.to}</span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-bg">
            <div className={`h-full rounded-full ${left < 0 ? "bg-bad" : "bg-good"}`} style={{ width: `${pct}%` }} />
          </div>
        </div>
      ) : (
        <p className="text-muted">Set the work hours above (or add labour to the quote) to see how many are left to assign.</p>
      )}
      {needed && left > 0 ? (
        <details>
          <summary className="cursor-pointer font-semibold text-accent">Fill the remaining {h1(left)} hours</summary>
          <div className="mt-2 flex flex-wrap items-end gap-3">
            <fieldset className="flex flex-wrap gap-x-3 gap-y-1">
              <legend className="mb-1 text-muted">Who</legend>
              {staff.map((s) => (
                <label key={s.id} className="flex items-center gap-1">
                  <input type="checkbox" checked={who.includes(s.id)} onChange={(e) => setWho((w) => (e.target.checked ? [...w, s.id] : w.filter((x) => x !== s.id)))} />
                  {s.name}
                </label>
              ))}
            </fieldset>
            <label className="field">Start each day
              <select className="input" value={start} onChange={(e) => setStart(e.target.value)} aria-label="Start each day">
                {Array.from({ length: 27 }, (_, k) => hm(6 * 60 + k * 30)).map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <label className="field">Up to (hours a day)
              <input className="input w-20" type="number" min={0.5} max={14} step={0.5} value={perDay} onChange={(e) => setPerDay(Number(e.target.value) || 8)} />
            </label>
            <label className="flex items-center gap-1.5 pb-2"><input type="checkbox" checked={skipWeekends} onChange={(e) => setSkipWeekends(e.target.checked)} />Skip weekends</label>
            <button type="button" className="btn-ghost" onClick={fill}>Fill</button>
          </div>
          <p className="mt-1 text-muted">Puts the hours on the first free days between the job&apos;s dates, in 30-minute steps. Days someone already has hours are left alone.</p>
        </details>
      ) : null}
      {msg && <p className="font-medium" role="status">{msg}</p>}
    </div>
  );
}
