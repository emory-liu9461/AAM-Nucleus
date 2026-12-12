import { ActionForm } from "@/components/ActionForm";
import { setJobWindow } from "@/app/staff-actions";
import { fmtYmd } from "@/lib/calendar";

/** The job's dates (its window) and the crew hours its work needs: shown fixed until "Change dates & hours" is pressed. */
export function JobWindowForm({ slug, jobId, start, end, workHours, quoteHours }: { slug: string; jobId: string; start: string; end: string; workHours: string | null; quoteHours: number | null }) {
  const day = (d: string) => fmtYmd(d, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const hours = workHours ? `${Number(workHours)} h` : quoteHours ? `${quoteHours} h (from the quote)` : "Not set";
  return (
    <details className="group rounded-lg border border-line p-3" data-window-box>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-6 gap-y-2 [&::-webkit-details-marker]:hidden">
        <dl className="flex flex-wrap gap-x-6 gap-y-2 group-open:hidden" data-window-view>
          <div><dt className="text-xs text-muted">Start</dt><dd className="font-semibold" data-view-start>{day(start)}</dd></div>
          <div><dt className="text-xs text-muted">End</dt><dd className="font-semibold" data-view-end>{day(end)}</dd></div>
          <div><dt className="text-xs text-muted">Work hours needed</dt><dd className="font-semibold">{hours}</dd></div>
        </dl>
        <span className="btn-ghost ml-auto group-open:hidden" data-change-window>📅 Change dates &amp; hours</span>
        <span className="ml-auto hidden text-sm text-accent group-open:inline">Cancel</span>
      </summary>
      <ActionForm action={setJobWindow.bind(null, slug, jobId)} submit="Save dates & hours" className="mt-3 flex flex-wrap items-end gap-2" closeDetails>
        <label className="field">Start<input type="date" name="startDate" className="input" defaultValue={start} required /></label>
        <label className="field">End<input type="date" name="endDate" className="input" defaultValue={end} required /></label>
        <label className="field">Work hours needed
          <input type="number" name="workHours" className="input w-32" min={0.5} step={0.5} defaultValue={workHours ? Number(workHours) : ""} placeholder={quoteHours ? `${quoteHours} (quote)` : "e.g. 16"} />
        </label>
        <p className="w-full text-xs text-muted">Crew hours in total (2 people for 8 hours = 16). Leave blank to use the quote&apos;s labour{quoteHours ? ` (${quoteHours} h)` : ""}. Booking time outside these dates widens them; they never shrink on their own.</p>
      </ActionForm>
    </details>
  );
}
