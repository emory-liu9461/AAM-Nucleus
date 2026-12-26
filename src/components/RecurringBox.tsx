import type { Job, ScheduleEvent } from "@/db/schema";
import { ActionForm } from "@/components/ActionForm";
import { moveVisit, saveRecurring, setRecurringState, skipVisit } from "@/app/recurring-actions";
import { EVERY_LABEL, nextBillingDay, seriesActive } from "@/lib/recurring";
import { fmtDay, fmtTime, localDay, localTime } from "@/lib/calendar";
import { moneyExact } from "@/lib/format";

/** Job page: the repeating-visit plan, its next visits (skip one), pause / resume / stop. */
export function RecurringBox({ slug, job, visits, staff, tz, today, wants }: { slug: string; job: Job; visits: ScheduleEvent[]; staff: { id: string; name: string }[]; tz: string; today: string; wants?: string }) {
  const r = job.recurring;
  // What the customer picked on the website form ("Weekly", "Every 2 weeks"…), as the default.
  const asked = wants === "Weekly" ? 1 : wants === "Every 2 weeks" ? 2 : wants === "Every 4 weeks" ? 4 : null;
  const on = seriesActive(r);
  const cents = (n: number) => (n / 100).toFixed(2);
  return (
    <section className="card space-y-3" id="recurring" data-recurring>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="card-title mb-0">🔁 Recurring service</div>
        {r && (
          <span className={`pill ${on ? "bg-good/15 text-good" : "bg-bg text-muted"}`}>
            {r.stoppedAt ? "Stopped" : r.paused ? "Paused" : `${EVERY_LABEL[r.every]} · ${moneyExact(r.perVisit)} a visit`}
          </span>
        )}
      </div>
      {!r && asked && <p className="rounded-lg bg-accent/10 p-2 text-sm" data-wants-recurring>The customer asked for <strong>{wants!.toLowerCase()}</strong> service on the website form.</p>}
      {!r && <p className="text-sm text-muted">Repeat this job on a schedule (weekly cleaning, lawn care…). Visits go on the schedule 8 weeks ahead and are topped up every day; the crew get them like any other booking.</p>}

      {r && on && (
        <div className="space-y-2">
          <div className="text-sm text-muted">
            Next visits{r.billing !== "none" ? <> · billed {r.billing === "visit" ? "after each visit" : "monthly"} (next bill {nextBillingDay(r, today)})</> : " · billed by hand"}
            {r.until ? ` · ends ${r.until}` : " · ongoing"}
          </div>
          {visits.length === 0 ? <p className="text-sm text-muted">No upcoming visits on the schedule.</p> : (
            <ul className="divide-y divide-line text-sm" data-recurring-visits>
              {visits.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center gap-3 py-1.5">
                  <span className="w-32">{fmtDay(v.startsAt, tz)}</span>
                  <span className="text-muted">{fmtTime(v.startsAt, tz)}–{fmtTime(v.endsAt, tz)}</span>
                  {v.title.includes("(moved)") && <span className="pill bg-amber-500/15 text-amber-700 dark:text-amber-300">moved</span>}
                  <details className="ml-auto">
                    <summary className="cursor-pointer text-xs text-accent hover:underline">Move</summary>
                    <form action={moveVisit.bind(null, slug, job.id, v.id)} className="mt-1 flex items-center gap-1.5">
                      <input className="input py-1 text-xs" type="date" name="date" defaultValue={localDay(v.startsAt, tz)} min={today} required />
                      <input className="input py-1 text-xs" type="time" name="time" step={900} defaultValue={localTime(v.startsAt, tz)} required />
                      <button className="btn py-1 text-xs">Move this week only</button>
                    </form>
                  </details>
                  <form action={skipVisit.bind(null, slug, job.id, v.id)}><button className="text-xs text-muted hover:text-bad hover:underline" title="Takes it off the schedule; it isn't billed">Skip</button></form>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <details open={!r}>
        <summary className="cursor-pointer text-sm font-medium text-accent">{r ? "Change the plan" : "Set up recurring visits"}</summary>
        <ActionForm action={saveRecurring.bind(null, slug, job.id)} submit={r ? "Save and rebuild upcoming visits" : "Start recurring service"} className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className="field">How often
            <select className="input" name="every" defaultValue={r?.every ?? asked ?? 1}>
              {([1, 2, 4] as const).map((n) => <option key={n} value={n}>{EVERY_LABEL[n]}</option>)}
            </select>
          </label>
          <label className="field">First visit<input className="input" type="date" name="firstDate" defaultValue={r?.firstDate ?? job.startDate ?? today} required /></label>
          <label className="field">Start time<input className="input" type="time" name="time" step={900} defaultValue={r?.time ?? "09:00"} required /></label>
          <label className="field">Hours per visit<input className="input" type="number" name="hours" min={0.25} max={12} step={0.25} defaultValue={r ? r.minutes / 60 : 3} required /></label>
          <label className="field">Price per visit (before tax)<input className="input" type="number" name="perVisit" min={0} step="0.01" defaultValue={r ? cents(r.perVisit) : ""} placeholder="150.00" /></label>
          <label className="field">Billing
            <select className="input" name="billing" defaultValue={r?.billing ?? "visit"}>
              <option value="visit">Invoice after each visit</option>
              <option value="month">One invoice a month (on the 1st)</option>
              <option value="none">I&apos;ll bill by hand</option>
            </select>
          </label>
          <label className="field">Last visit (optional)<input className="input" type="date" name="until" defaultValue={r?.until ?? ""} /><span className="font-normal">Blank = ongoing.</span></label>
          {staff.length > 0 && (
            <fieldset className="field sm:col-span-2">Crew on every visit
              <div className="flex flex-wrap gap-3 font-normal">
                {staff.map((s) => <label key={s.id} className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="staff" value={s.id} defaultChecked={r?.staffIds?.includes(s.id)} /> {s.name}</label>)}
              </div>
            </fieldset>
          )}
          <p className="text-xs text-muted sm:col-span-3">Invoices are texted and emailed to the customer with their pay link. Skipped visits aren&apos;t billed. Each week is its own booking: move or skip one visit without changing the rest. Saving plan changes rebuilds upcoming visits (moves are reset to the new plan; skipped days stay skipped).</p>
        </ActionForm>
      </details>

      {r && (
        <div className="flex flex-wrap gap-2 border-t border-line pt-3">
          {on && <form action={setRecurringState.bind(null, slug, job.id, "pause")}><button className="btn-ghost text-sm">⏸ Pause</button></form>}
          {!on && <form action={setRecurringState.bind(null, slug, job.id, "resume")}><button className="btn-ghost text-sm">▶ {r.stoppedAt ? "Restart" : "Resume"}</button></form>}
          {!r.stoppedAt && <form action={setRecurringState.bind(null, slug, job.id, "stop")}><button className="btn-ghost text-sm text-bad">⏹ Stop for good</button></form>}
        </div>
      )}
    </section>
  );
}
