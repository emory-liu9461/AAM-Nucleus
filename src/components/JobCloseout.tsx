import { ActionForm } from "./ActionForm";
import { agreeBalance, closeOut } from "@/app/closeout-actions";
import { CLOSEOUT_DISCLOSURE, closeoutPhase } from "@/lib/closeout";
import type { Job } from "@/db/schema";
import { moneyExact } from "@/lib/format";

type Figures = { contract: number; billed: number; collected: number; waiting: number; owing: number; unpaid: { number: string; amount: number }[] };

/** Close out a job the customer cancelled part way, or (once closed) its record and the agreed balance. */
export function JobCloseout({ slug, job, f, tz, invoiceNumber }: { slug: string; job: Job; f: Figures; tz: string; invoiceNumber?: string | null }) {
  const co = job.closeout;
  const when = (d: string) => new Date(d).toLocaleDateString("en-US", { timeZone: tz, month: "short", day: "numeric", year: "numeric" });
  const Fig = ({ k, v, note, attr }: { k: string; v: string; note?: string; attr?: string }) => (
    <div className="rounded-md border border-line px-2.5 py-1.5" {...(attr ? { [attr]: "" } : {})}>
      <div className="text-xs text-muted">{k}</div>
      <div className="font-semibold">{v}</div>
      {note && <div className="text-[11px] text-muted">{note}</div>}
    </div>
  );
  const settleFields = (
    <>
      <fieldset className="field">
        <legend className="mb-1">The remaining balance</legend>
        <label className="flex items-center gap-1.5 font-normal text-ink"><input type="radio" name="settle" value="to_agree" defaultChecked /> To be agreed with the customer</label>
        <label className="flex items-center gap-1.5 font-normal text-ink"><input type="radio" name="settle" value="none" /> Agreed: nothing more is owed</label>
        <label className="flex flex-wrap items-center gap-1.5 font-normal text-ink"><input type="radio" name="settle" value="amount" /> Agreed: bill <span className="flex items-center gap-1">$<input className="input w-28 py-1" name="agreedAmount" type="number" min={0} step={0.01} placeholder="0.00" data-agreed-amount /></span> plus tax, due now</label>
      </fieldset>
    </>
  );

  if (co) {
    const left = co.balance === "to_agree";
    return (
      <section className={`card space-y-3 text-sm ${left ? "border-warn/50" : ""}`} id="closeout" data-closeout={co.balance}>
        <div className="card-title mb-0">🛑 Closed out: the customer cancelled</div>
        <p className="text-muted">{when(co.at)} by {co.byName} · {co.phase}. {co.reason}</p>
        <div className="grid gap-2 sm:grid-cols-3">
          <Fig k="Collected to date (kept as earned)" v={moneyExact(co.collected)} note={co.waiting ? `${moneyExact(co.waiting)} more recorded, waiting to be confirmed` : undefined} />
          <Fig k="Bills voided at close-out" v={co.voided.length ? co.voided.join(", ") : "None"} />
          <Fig
            k="Remaining balance"
            v={left ? "To be agreed" : co.agreedAmount ? `${moneyExact(co.agreedAmount)} + tax` : "Nothing more owed"}
            note={!left ? `Agreed ${when(co.agreedAt!)}${invoiceNumber ? ` · invoice ${invoiceNumber}` : ""}${co.agreedNote ? ` · ${co.agreedNote}` : ""}` : undefined}
            attr="data-closeout-balance"
          />
        </div>
        <p className="rounded-md bg-bg p-2 text-xs text-muted">{CLOSEOUT_DISCLOSURE}</p>
        {co.told && <p className="text-xs text-muted">The customer was told by {co.told}.</p>}
        {left && (
          <ActionForm action={agreeBalance.bind(null, slug, job.id)} submit="Record the agreed balance" pendingText="Saving…" className="grid gap-2 rounded-lg border border-line p-3">
            <div className="font-medium">Agreed with the customer</div>
            <label className="field max-w-xs">Amount still owed, before tax ($)<input className="input" name="agreedAmount" type="number" min={0} step={0.01} required placeholder="0 if nothing more is owed" /></label>
            <label className="field">Note<input className="input" name="note" maxLength={500} placeholder="e.g. Agreed by phone: materials ordered for the job" /></label>
            <label className="flex items-center gap-1.5"><input type="checkbox" name="tell" defaultChecked /> Text or email the customer the agreed balance (and the payment link)</label>
          </ActionForm>
        )}
      </section>
    );
  }

  if (job.status !== "scheduled" && job.status !== "in_progress") return null;
  const unbilledWork = Math.max(0, f.contract - f.billed);
  return (
    <details className="card text-sm" id="closeout" data-closeout-open>
      <summary className="cursor-pointer font-medium text-bad">🛑 Customer cancelled? Close out this job</summary>
      <div className="mt-3 space-y-3">
        <p className="text-muted">The job is at: <b className="text-ink">{closeoutPhase(job)}</b>. Closing it out cancels the crew&apos;s bookings still to come (they get calendar cancellations), keeps the hours already worked for job costing, and marks the job Cancelled.</p>
        <div className="grid gap-2 sm:grid-cols-4">
          <Fig k="Contract (with approved changes)" v={moneyExact(f.contract)} />
          <Fig k="Collected to date" v={moneyExact(f.collected)} note={f.waiting ? `+ ${moneyExact(f.waiting)} waiting to be confirmed` : "kept as earned"} attr="data-closeout-collected" />
          <Fig k="Billed, not paid" v={moneyExact(f.owing)} note={f.unpaid.length ? f.unpaid.map((u) => u.number).join(", ") : undefined} />
          <Fig k="Not billed yet" v={moneyExact(unbilledWork)} />
        </div>
        <ActionForm action={closeOut.bind(null, slug, job.id)} submit="Close out the job" pendingText="Closing out…" confirm="Close out this job? Its upcoming bookings are cancelled and the job is marked Cancelled." className="grid gap-3">
          <label className="field">Why (for the record)<textarea className="input" name="reason" rows={2} required minLength={3} maxLength={1000} placeholder="e.g. Customer cancelled after the schedule was confirmed: selling the house" /></label>
          {f.unpaid.length > 0 && (
            <label className="flex items-start gap-1.5"><input type="checkbox" name="voidUnpaid" defaultChecked className="mt-0.5" /> <span>Void the unpaid bill{f.unpaid.length === 1 ? "" : "s"} ({f.unpaid.map((u) => `${u.number}, ${moneyExact(u.amount)}`).join("; ")}). The balance is settled by agreement instead.</span></label>
          )}
          {settleFields}
          <label className="flex items-center gap-1.5"><input type="checkbox" name="tell" /> Text or email the customer that the project is closed (with the balance, as agreed)</label>
          <div className="rounded-md border border-warn/50 bg-warn/5 p-2.5" data-closeout-disclosure>
            <p className="font-semibold">How the money is handled</p>
            <p className="mt-1">{CLOSEOUT_DISCLOSURE}</p>
            <label className="mt-2 flex items-start gap-1.5"><input type="checkbox" name="ack" required className="mt-0.5" /> <span>I understand: {moneyExact(f.collected)} collected to date is kept as earned, and any remaining balance is agreed with the customer.</span></label>
          </div>
        </ActionForm>
      </div>
    </details>
  );
}
