import { approveChecklist, unapproveChecklist } from "@/app/checklist-actions";

/**
 * The task list's approval: the office or the job's manager checks the list and approves it before the
 * job starts. Until then the crew can see it but can't tick anything off.
 */
export function ChecklistApproval({ jobId, approvedAt, approvedBy, canApprove, canUndo, fmt, notReady, differences = 0 }: { jobId: string; approvedAt: Date | null; approvedBy: string | null; canApprove: boolean; canUndo: boolean; fmt: (d: Date) => string; notReady?: string | null; differences?: number }) {
  if (approvedAt)
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-good/40 bg-good/10 px-3 py-2 text-sm" data-checklist-approved>
        <span className="font-semibold text-good">✓ Task list approved</span>
        <span className="text-muted">{approvedBy ? `by ${approvedBy} ` : ""}{fmt(approvedAt)}</span>
        {canApprove && canUndo && (
          <form action={unapproveChecklist.bind(null, jobId)} className="ml-auto"><button className="text-xs text-muted hover:text-ink">Undo approval</button></form>
        )}
      </div>
    );
  return (
    <div className="space-y-2 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm" data-checklist-unapproved>
      <div className="font-semibold">🔒 Task list not approved yet</div>
      <p className="text-muted">
        {canApprove
          ? "Check every task below (specific steps, the right crew and times), then approve it. Until then the job can't start and the crew can't tick anything off."
          : "The office or the job's manager checks the task list and approves it before work starts. You'll be able to tick tasks off then."}
      </p>
      {canApprove && notReady && <p className="text-sm font-medium" data-approve-not-ready>{notReady}</p>}
      {canApprove && !notReady && (
        <form action={approveChecklist.bind(null, jobId)} className="space-y-2">
          {differences > 0 && (
            <label className="flex items-start gap-2 text-sm" data-ack-quote>
              <input type="checkbox" name="ackQuote" required className="mt-0.5" />
              <span>I&apos;ve checked the {differences === 1 ? "difference" : `${differences} differences`} from the quote{" "}<a href="#quote-checks" className="text-accent hover:underline">(see the checks)</a> and the plan is right.</span>
            </label>
          )}
          <button className="btn" data-approve-checklist>✓ Approve task list</button>
        </form>
      )}
    </div>
  );
}
