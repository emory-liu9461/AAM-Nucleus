import { ActionForm } from "@/components/ActionForm";
import { setJobWindow } from "@/app/staff-actions";

/** The job's dates (its window) and the crew hours its work needs. */
export function JobWindowForm({ slug, jobId, start, end, workHours, quoteHours }: { slug: string; jobId: string; start: string; end: string; workHours: string | null; quoteHours: number | null }) {
  return (
    <ActionForm action={setJobWindow.bind(null, slug, jobId)} submit="Save dates & hours" className="flex flex-wrap items-end gap-2 rounded-lg border border-line p-3">
      <label className="field">Start<input type="date" name="startDate" className="input" defaultValue={start} required /></label>
      <label className="field">End<input type="date" name="endDate" className="input" defaultValue={end} required /></label>
      <label className="field">Work hours needed
        <input type="number" name="workHours" className="input w-32" min={0.5} step={0.5} defaultValue={workHours ? Number(workHours) : ""} placeholder={quoteHours ? `${quoteHours} (quote)` : "e.g. 16"} />
      </label>
      <p className="w-full text-xs text-muted">Crew hours in total (2 people for 8 hours = 16). Leave blank to use the quote&apos;s labour{quoteHours ? ` (${quoteHours} h)` : ""}. Booking time outside these dates widens them; they never shrink on their own.</p>
    </ActionForm>
  );
}
