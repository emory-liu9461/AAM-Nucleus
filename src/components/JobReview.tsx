import { ActionForm } from "@/components/ActionForm";
import { completeJob, reopenJob } from "@/app/checklist-actions";

/**
 * The final check, at the top of the checklist: while the crew works it shows progress; once every
 * item is done the managers check the work (sign-off photos are on the items) and complete the job.
 */
export function JobReview({ jobId, stage, done, total, approver, managers, reviewed }: {
  jobId: string;
  stage: "working" | "ready" | "completed";
  done: number;
  total: number;
  approver: boolean;
  managers: string[];
  reviewed: { by: string | null; at: Date | null; note: string | null; when: string | null };
}) {
  const who = managers.length ? managers.join(" or ") : "the job's manager";
  if (stage === "completed")
    return (
      <div className="space-y-1 rounded-lg border border-good/50 bg-good/10 p-3 text-sm" data-review="completed">
        <div className="font-semibold text-good">✅ Job complete{reviewed.by ? ` · work checked by ${reviewed.by}` : ""}{reviewed.when ? `, ${reviewed.when}` : ""}</div>
        {reviewed.note && <p className="italic">“{reviewed.note}”</p>}
        {approver && <form action={reopenJob.bind(null, jobId)}><button className="text-xs text-accent hover:underline">Reopen the job</button></form>}
      </div>
    );
  if (stage === "ready")
    return (
      <div className="space-y-2 rounded-lg border border-good/50 bg-good/10 p-3 text-sm" data-review="ready">
        <div className="font-semibold text-good">✅ Checklist complete: ready for {approver ? "your" : `${who}'s`} check</div>
        {approver ? (
          <>
            <p className="text-xs">Check the work and the sign-off photos on the items below. If something needs fixing, use <b>Send back</b> on that item and the crew sees what to fix. When it&apos;s right, complete the job: the customer gets the completed message and review link (if they&apos;re on in Settings).</p>
            <ActionForm action={completeJob.bind(null, jobId)} submit="✓ Approve the work and complete the job" pendingText="Completing…" className="space-y-2">
              <input className="input w-full min-w-0" name="note" maxLength={1000} placeholder="Note for the team (optional), e.g. Great job, customer happy with the trim" />
            </ActionForm>
          </>
        ) : (
          <p className="text-xs">Waiting for {who} to check the work and complete the job.</p>
        )}
      </div>
    );
  return (
    <div className="space-y-1 text-xs text-muted" data-review="working">
      <p>{done} of {total} items done. When they&apos;re all done, {approver ? "you check" : `${who} checks`} the work and complete{approver ? "" : "s"} the job.</p>
      {approver && total > 0 && (
        <details>
          <summary className="cursor-pointer text-accent">Complete the job now</summary>
          <ActionForm action={completeJob.bind(null, jobId)} submit="Complete the job" pendingText="Completing…" className="mt-2 space-y-2">
            <label className="flex items-center gap-2 text-ink"><input type="checkbox" name="anyway" /> Complete anyway: {total - done} item{total - done === 1 ? " isn't" : "s aren't"} done</label>
            <input className="input w-full min-w-0" name="note" maxLength={1000} placeholder="Why (optional), e.g. Customer cancelled the closet" />
          </ActionForm>
        </details>
      )}
    </div>
  );
}
