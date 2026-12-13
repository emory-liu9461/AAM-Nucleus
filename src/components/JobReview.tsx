import { ActionForm } from "@/components/ActionForm";
import { checkWork, completeJob, reopenJob, uncheckWork } from "@/app/checklist-actions";
import type { ReviewStage } from "@/lib/job-review";

type Check = { by: string | null; note: string | null; when: string | null };

/**
 * The two checks, at the top of the checklist (and of the page once the checklist is done):
 *   1. the manager checks the work (sign-off photos are on the items), then
 *   2. the owner confirms the job is done, which completes it.
 * While the crew works it shows progress.
 */
export function JobReview({ jobId, stage, done, total, me, managers, reviewed, confirmed, invoice = null }: {
  jobId: string;
  stage: ReviewStage;
  done: number;
  total: number;
  /** check: step 1 (job's managers); confirm: step 2 (owners); both: an owner who manages the job, or a job nobody manages */
  me: { check: boolean; confirm: boolean; both: boolean };
  managers: string[];
  reviewed: Check;
  confirmed: Check;
  /** The final bill, for people who see the money: its pay page and whether the customer was sent it. */
  invoice?: { number: string; href: string; owing: string | null; sent: string | null } | null;
}) {
  const who = managers.length ? managers.join(" or ") : "the job's manager";
  const open = total - done;
  const anyway = (text: string) =>
    open > 0 && <label className="flex items-center gap-2 text-ink"><input type="checkbox" name="anyway" /> {text}: {open} item{open === 1 ? " isn't" : "s aren't"} done</label>;
  const note = (placeholder: string) => <input className="input w-full min-w-0" name="note" maxLength={1000} placeholder={placeholder} />;

  const steps = (
    <ol className="flex flex-wrap gap-2 text-xs" data-steps>
      <li className={`rounded-full px-2 py-0.5 ${stage === "checked" || stage === "completed" ? "bg-good/20 font-medium text-good" : stage === "ready" ? "bg-accent/15 font-medium text-accent" : "bg-bg text-muted"}`} data-step="check">
        {stage === "checked" || stage === "completed" ? "✓" : "1"} Manager checks the work{reviewed.by && (stage === "checked" || stage === "completed") ? `: ${reviewed.by}` : ""}
      </li>
      <li className={`rounded-full px-2 py-0.5 ${stage === "completed" ? "bg-good/20 font-medium text-good" : stage === "checked" ? "bg-accent/15 font-medium text-accent" : "bg-bg text-muted"}`} data-step="confirm">
        {stage === "completed" ? "✓" : "2"} Owner confirms it&apos;s done{confirmed.by && stage === "completed" ? `: ${confirmed.by}` : ""}
      </li>
    </ol>
  );

  if (stage === "completed")
    return (
      <div className="space-y-1.5 rounded-lg border border-good/50 bg-good/10 p-3 text-sm" data-review="completed">
        <div className="font-semibold text-good">✅ Job complete</div>
        {steps}
        <p className="text-xs">
          {reviewed.by ? <>Work checked by <b>{reviewed.by}</b>{reviewed.when ? `, ${reviewed.when}` : ""}. </> : <>Completed without a manager&apos;s check. </>}
          {confirmed.by ? <>Confirmed done by <b>{confirmed.by}</b>{confirmed.when ? `, ${confirmed.when}` : ""}.</> : null}
        </p>
        {reviewed.note && <p className="text-xs italic">Manager: “{reviewed.note}”</p>}
        {confirmed.note && <p className="text-xs italic">Owner: “{confirmed.note}”</p>}
        {invoice && (
          <p className="text-xs" data-review-invoice>
            🧾 Invoice <a href={invoice.href} target="_blank" className="font-semibold text-accent hover:underline" data-review-invoice-link>{invoice.number}</a>
            {invoice.owing ? ` · ${invoice.owing} to pay` : " · paid ✓"}
            {invoice.sent ? ` · link sent to the customer by ${invoice.sent}` : " · not sent yet: send it from Invoices & payments"}
            {" · on their project page"}
          </p>
        )}
        {(me.check || me.confirm) && <form action={reopenJob.bind(null, jobId)}><button className="text-xs text-accent hover:underline">Reopen the job</button></form>}
      </div>
    );

  if (stage === "checked")
    return (
      <div className="space-y-2 rounded-lg border border-good/50 bg-good/10 p-3 text-sm" data-review="checked">
        <div className="font-semibold text-good">🔎 Work checked by {reviewed.by ?? "the manager"}{reviewed.when ? `, ${reviewed.when}` : ""}: {me.confirm ? "confirm the job is done" : "waiting for the owner"}</div>
        {steps}
        {reviewed.note && <p className="text-xs italic">“{reviewed.note}”</p>}
        {me.confirm ? (
          <>
            <p className="text-xs">Step 2 of 2. Confirming completes the job: the customer gets the completed message and review link (if they&apos;re on in Settings). Something not right? Use <b>Send back</b> on that item: the crew sees what to fix and the work is checked again.</p>
            <ActionForm action={completeJob.bind(null, jobId)} submit="✓ Confirm the job is done" pendingText="Completing…" className="space-y-2">
              {anyway("Complete anyway")}
              {note("Note for the team (optional), e.g. Customer called to say thanks")}
            </ActionForm>
          </>
        ) : (
          <p className="text-xs">Waiting for the owner to confirm the job is done.</p>
        )}
        {me.check && !me.confirm && <form action={uncheckWork.bind(null, jobId)}><button className="text-xs text-accent hover:underline">Take back my check</button></form>}
      </div>
    );

  if (stage === "ready")
    return (
      <div className="space-y-2 rounded-lg border border-good/50 bg-good/10 p-3 text-sm" data-review="ready">
        <div className="font-semibold text-good">✅ Checklist complete: {me.both || me.check ? "ready for your check" : `waiting for ${who} to check the work`}</div>
        {steps}
        {me.both ? (
          <>
            <p className="text-xs">You manage this job, so your check counts for both steps. Check the work and the sign-off photos on the items. If something needs fixing, use <b>Send back</b> on that item. When it&apos;s right, complete the job: the customer gets the completed message and review link (if they&apos;re on in Settings).</p>
            <ActionForm action={completeJob.bind(null, jobId)} submit="✓ Check the work and complete the job" pendingText="Completing…" className="space-y-2">
              {note("Note for the team (optional), e.g. Great job, customer happy with the trim")}
            </ActionForm>
          </>
        ) : me.check ? (
          <>
            <p className="text-xs">Step 1 of 2. Check the work and the sign-off photos on the items. If something needs fixing, use <b>Send back</b> on that item and the crew sees what to fix. When it&apos;s right, mark it checked: the owner then confirms the job is done.</p>
            <ActionForm action={checkWork.bind(null, jobId)} submit="✓ Work checked: send to the owner" pendingText="Saving…" className="space-y-2">
              {note("Note for the owner (optional), e.g. Trim touched up, customer happy")}
            </ActionForm>
          </>
        ) : (
          <p className="text-xs">After {who} checks the work, the owner confirms the job is done.</p>
        )}
        {me.confirm && !me.both && (
          <details className="text-xs">
            <summary className="cursor-pointer text-accent">Confirm without the manager&apos;s check</summary>
            <ActionForm action={completeJob.bind(null, jobId)} submit="Complete the job" pendingText="Completing…" className="mt-2 space-y-2">
              <input type="hidden" name="skip" value="on" />
              {note("Why (optional), e.g. I checked it myself on site")}
            </ActionForm>
          </details>
        )}
      </div>
    );

  return (
    <div className="space-y-1 text-xs text-muted" data-review="working">
      <p>{done} of {total} items done. When they&apos;re all done, {me.check || me.both ? "you check" : `${who} checks`} the work, then {me.confirm ? "you confirm" : "the owner confirms"} the job is done.</p>
      {total > 0 && (me.check || me.confirm) && (
        <details>
          <summary className="cursor-pointer text-accent">Finish early</summary>
          {me.confirm ? (
            <ActionForm action={completeJob.bind(null, jobId)} submit="Complete the job" pendingText="Completing…" className="mt-2 space-y-2">
              {!me.both && <input type="hidden" name="skip" value="on" />}
              {anyway("Complete anyway")}
              {note("Why (optional), e.g. Customer cancelled the closet")}
            </ActionForm>
          ) : (
            <ActionForm action={checkWork.bind(null, jobId)} submit="Mark the work checked" pendingText="Saving…" className="mt-2 space-y-2">
              {anyway("Mark it checked anyway")}
              {note("Why (optional), e.g. Customer cancelled the closet")}
            </ActionForm>
          )}
        </details>
      )}
    </div>
  );
}
