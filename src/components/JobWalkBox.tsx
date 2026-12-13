import { ActionForm } from "./ActionForm";
import { clearJobWalkNow, recordJobWalk } from "@/app/field-actions";
import { WALK_ITEMS, type WalkStatus } from "@/lib/job-walk";
import { localDay } from "@/lib/calendar";

/** The pre-quote job walk with the customer: record it (what was covered), or, for the office, quote without one. */
export function JobWalkBox({ id, status, tz, canSkip, compact = false }: { id: string; status: WalkStatus; tz: string; canSkip: boolean; compact?: boolean }) {
  const w = status.walk;
  const when = (d: string | Date) => new Date(d).toLocaleDateString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" });
  const tone = status.state === "done" ? "border-good/40 bg-good/5" : status.state === "skipped" ? "border-line" : status.state === "missed" ? "border-warn/50 bg-warn/5" : "border-accent/40 bg-accent/5";
  return (
    <div className={`space-y-2 rounded-lg border p-3 text-sm ${tone}`} id="job-walk" data-job-walk={status.state}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold">
          {status.state === "done" ? "✅ Job walked with the customer" : status.state === "skipped" ? "⏭️ Quoting without a job walk" : "🚶 Walk the job with the customer"}
        </div>
        {w && (
          <details className="text-xs">
            <summary className="cursor-pointer text-muted hover:text-ink">Change…</summary>
            <form action={clearJobWalkNow.bind(null, id)} className="mt-1">
              <button className="text-bad hover:underline" data-walk-clear>Clear this record</button>
            </form>
          </details>
        )}
      </div>
      {status.state === "done" && w && (
        <div className="space-y-1">
          <p className="text-xs text-muted">{when(w.at)} · {w.byName}</p>
          <ul className="grid gap-x-4 gap-y-0.5 text-xs sm:grid-cols-2">
            {WALK_ITEMS.map(([k, l]) => (
              <li key={k} className={w.covered.includes(k) ? "" : "text-muted line-through"} data-walk-item={k} data-covered={w.covered.includes(k) ? "1" : "0"}>{w.covered.includes(k) ? "✓" : "✗"} {l}</li>
            ))}
          </ul>
          {w.notes && <p className="whitespace-pre-wrap rounded-md bg-bg p-2 text-xs">{w.notes}</p>}
        </div>
      )}
      {status.state === "skipped" && w && <p className="text-xs text-muted">{w.byName}, {when(w.at)}: {w.skipped}</p>}
      {!w && (
        <>
          <p className="text-xs text-muted">
            {status.state === "booked" ? `Site visit ${when(status.visitAt!)}. ` : status.state === "missed" ? `The site visit was ${when(status.visitAt!)}: was the job walked? ` : ""}
            Before quoting, walk the job with the customer: measure, agree the scope in person and spot anything that changes the price. The quote can&apos;t be approved without it unless someone ticks that it was checked.
          </p>
          <details open={!compact && status.state === "missed"}>
            <summary className="cursor-pointer font-medium text-accent" data-walk-open>Record the job walk</summary>
            <ActionForm action={recordJobWalk.bind(null, id)} submit="Save the job walk" pendingText="Saving…" className="mt-2 grid gap-2">
              <input type="hidden" name="mode" value="walk" />
              <label className="field max-w-[12rem]">Date<input className="input" type="date" name="date" defaultValue={localDay(new Date(), tz)} /></label>
              <fieldset className="field">
                <legend className="mb-1">What you covered</legend>
                <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
                  {WALK_ITEMS.map(([k, l]) => (
                    <label key={k} className="flex items-center gap-1.5 font-normal text-ink"><input type="checkbox" name="covered" value={k} />{l}</label>
                  ))}
                </div>
              </fieldset>
              <label className="field">Notes for the quote<textarea className="input" name="notes" rows={3} placeholder="Measurements, what the customer wants, access, anything that changes the price" /></label>
            </ActionForm>
          </details>
          {canSkip && (
            <details>
              <summary className="cursor-pointer text-xs text-muted hover:text-ink" data-walk-skip-open>Quote without a walk…</summary>
              <ActionForm action={recordJobWalk.bind(null, id)} submit="Quote without a walk" pendingText="Saving…" className="mt-2 grid gap-2">
                <input type="hidden" name="mode" value="skip" />
                <label className="field">Why<input className="input" name="skip" required minLength={3} maxLength={500} placeholder="e.g. Repeat customer, same work as last year; customer sent photos and measurements" /></label>
              </ActionForm>
            </details>
          )}
        </>
      )}
    </div>
  );
}
