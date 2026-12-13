import Link from "next/link";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/db";
import type { Business, Job, User } from "@/db/schema";
import { createInvoice, voidInvoice } from "@/app/actions";
import { billFinalNow, resendOutstanding, markJobPaid, recordPayment, removePayment, sendInvoiceLink } from "@/app/payment-actions";
import { ActionForm } from "@/components/ActionForm";
import { Badge } from "@/components/Badge";
import { CopyButton } from "@/components/CopyButton";
import { uninvoicedChangeOrders } from "@/lib/change-orders";
import { fmtDate, moneyExact } from "@/lib/format";
import { HANDED_IN, PAYMENT_METHODS, paymentLabel } from "@/lib/payments";
import { isDone, jobPayment, invoicePaidSql } from "@/lib/job-paid";

const { invoices, payments, users } = schema;
const confirmer = alias(users, "confirmer");

/**
 * The job's invoices and payments on its page (#invoices): what's billed, paid and owing, Fully paid,
 * each invoice with its payments, Record payment, the customer's pay link, and New invoice. Uses the
 * same actions as the Invoices page.
 */
export async function JobInvoices({ b, user, job, base, tz }: { b: Business; user: Pick<User, "id" | "role">; job: Job; base: string; tz: string }) {
  const owner = user.role === "owner";
  const [list, summary, cos] = await Promise.all([
    db.select({ inv: invoices, paid: invoicePaidSql }).from(invoices).where(eq(invoices.jobId, job.id)).orderBy(asc(invoices.issuedAt), asc(invoices.createdAt)),
    jobPayment(job),
    uninvoicedChangeOrders([job.id]),
  ]);
  const ids = list.map((r) => r.inv.id);
  const history = ids.length
    ? await db.select({ p: payments, by: users.name, confirmedBy: confirmer.name }).from(payments).leftJoin(users, eq(users.id, payments.createdById)).leftJoin(confirmer, eq(confirmer.id, payments.confirmedById)).where(inArray(payments.invoiceId, ids)).orderBy(payments.receivedAt)
    : [];
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
  const live = list.filter((r) => r.inv.status !== "void");
  const paidState = job.paidAt ? (job.paidManually ? "✓ Fully paid (ticked by hand)" : "✓ Fully paid") : summary.owing > 0 ? `${moneyExact(summary.owing)} owing` : summary.unbilled > 0 ? `${moneyExact(summary.unbilled)} not billed yet (before tax)` : live.length ? "Waiting for payments to be confirmed" : "Nothing billed yet";

  return (
    <section className="card min-w-0 space-y-4" id="invoices">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="card-title mb-0">🧾 Invoices &amp; payments</div>
          <p className="text-xs text-muted">Bill the job, record what the customer pays, and send them the link to pay. A completed job that&apos;s fully paid moves to Closed.</p>
        </div>
        <Link className="text-xs text-accent hover:underline" href={`/b/${b.slug}/invoices?view=all`}>All invoices →</Link>
      </div>

      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4" data-job-money>
        <div className="rounded-lg border border-line p-2"><div className="text-xs text-muted">Contract (before tax)</div><div className="font-semibold">{moneyExact(job.contractValue)}</div></div>
        <div className="rounded-lg border border-line p-2"><div className="text-xs text-muted">Billed</div><div className="font-semibold">{moneyExact(summary.billed)}</div></div>
        <div className="rounded-lg border border-line p-2"><div className="text-xs text-muted">Paid</div><div className="font-semibold">{moneyExact(summary.paid)}{summary.waiting > 0 && <span className="ml-1 text-xs font-normal text-muted">+ {moneyExact(summary.waiting)} to confirm</span>}</div></div>
        <div className={`rounded-lg border p-2 ${job.paidAt ? "border-good/50 bg-good/10" : "border-line"}`}><div className="text-xs text-muted">Status</div><div className={`font-semibold ${job.paidAt ? "text-good" : summary.owing > 0 ? "text-bad" : ""}`} data-paid-state>{paidState}</div></div>
      </div>

      {isDone(job.status) && summary.unbilled > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm" data-final-missing>
          <p className="min-w-0 flex-1">This job is complete, but <b>{moneyExact(summary.unbilled)}</b> (before tax) of the contract isn&apos;t billed yet. That happens when a job was completed before final invoices were automatic, or with the Final invoice message off.</p>
          <ActionForm action={billFinalNow.bind(null, b.slug, job.id)} submit="Make the final invoice and send it" pendingText="Billing…">{null}</ActionForm>
        </div>
      )}

      {summary.owing > 0 && (
        <div className="flex flex-wrap items-center gap-3 text-sm" data-resend-owing>
          <ActionForm action={resendOutstanding.bind(null, b.slug, job.id)} submit={`Resend outstanding invoices (${moneyExact(summary.owing)})`} pendingText="Sending…">{null}</ActionForm>
          <span className="text-xs text-muted">Texts and emails the customer each unpaid invoice with its link to pay, in one message.</span>
        </div>
      )}

      {list.length === 0 ? (
        <p className="text-sm text-muted">No invoices for this job yet.</p>
      ) : (
        <ul className="space-y-3">
          {list.map(({ inv, paid }) => {
            const balance = inv.amount - Number(paid);
            const open = inv.status === "sent" || inv.status === "partial";
            const overdue = open && inv.dueAt < today;
            const pays = history.filter((h) => h.p.invoiceId === inv.id);
            return (
              <li key={inv.id} className={`rounded-lg border border-line p-3 text-sm ${inv.status === "void" ? "opacity-60" : ""}`} data-invoice={inv.number}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <a className="font-semibold text-accent hover:underline" href={`/pay/${inv.payToken}`} target="_blank" rel="noreferrer" title="The invoice as the customer sees it">{inv.number}</a>
                  <Badge value={overdue ? "overdue" : inv.status} />
                  <span className="min-w-0 flex-1 text-muted">{inv.description}</span>
                  <span>{moneyExact(inv.amount)}{inv.taxAmount > 0 && <span className="text-xs text-muted"> incl. {inv.taxLabel}</span>}</span>
                  {inv.status !== "void" && <span className={`font-medium ${balance > 0 ? "" : "text-good"}`}>{balance > 0 ? `${moneyExact(balance)} owing` : "Paid ✓"}</span>}
                </div>
                <div className="mt-0.5 text-xs text-muted">Issued {fmtDate(inv.issuedAt)} · due <span className={overdue ? "text-bad" : ""}>{fmtDate(inv.dueAt)}</span></div>
                {pays.length > 0 && (
                  <ul className="mt-2 space-y-1 text-xs">
                    {pays.map(({ p, by, confirmedBy }) => (
                      <li key={p.id} className="flex flex-wrap items-center gap-x-1.5" data-payment>
                        <span className="font-semibold">{moneyExact(p.amount)}</span>
                        <span>{paymentLabel(p.method)}</span>
                        <span className="text-muted">· {fmtDate(p.receivedAt)}{p.reference?.startsWith("stripe:") ? " · paid online" : by ? ` · by ${by}` : ""}</span>
                        {p.reference && !p.reference.startsWith("stripe:") && <span className="text-muted">· {p.reference}</span>}
                        {HANDED_IN.includes(p.method) && (p.confirmedAt ? <span className="text-good">✓ confirmed{confirmedBy && confirmedBy !== by ? ` by ${confirmedBy}` : ""}</span> : <span className="rounded bg-amber-400/20 px-1 text-amber-700">to confirm{owner ? " (on the Invoices page)" : ""}</span>)}
                        {!p.reference?.startsWith("stripe:") && (owner || !p.confirmedAt || p.createdById === user.id) && (
                          <ActionForm action={removePayment.bind(null, b.slug, p.id)} submit="Remove" pendingText="…" confirm={`Remove the ${moneyExact(p.amount)} ${paymentLabel(p.method)} payment from ${inv.number}?`} className="inline [&_.btn]:border-0 [&_.btn]:bg-transparent [&_.btn]:p-0 [&_.btn]:text-xs [&_.btn]:text-muted [&_.btn]:shadow-none [&_.btn:hover]:text-bad"><span /></ActionForm>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {inv.status !== "void" && (
                  <div className="mt-2 flex flex-wrap items-start gap-2">
                    {open && (
                      <details className="min-w-0">
                        <summary className="btn cursor-pointer list-none py-1 text-xs">Record payment</summary>
                        <ActionForm action={recordPayment.bind(null, b.slug, inv.id)} submit="Save payment" pendingText="Saving…" className="mt-2 grid w-full max-w-xs gap-2 rounded-lg border border-line bg-panel p-3 text-xs [&_.btn]:py-1.5 [&_.btn]:text-xs">
                          <label className="field">Amount ($)<input className="input py-1 text-sm" name="amount" inputMode="decimal" defaultValue={(balance / 100).toFixed(2)} required /></label>
                          <label className="field">Paid by
                            <select className="input py-1 text-sm" name="method" defaultValue="etransfer">
                              {PAYMENT_METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                            </select>
                          </label>
                          <label className="field">Date received<input className="input py-1 text-sm" type="date" name="receivedOn" defaultValue={today} max={today} /></label>
                          <label className="field">Reference or note<input className="input py-1 text-sm" name="reference" placeholder="Cheque #, e-Transfer code…" maxLength={200} /></label>
                        </ActionForm>
                      </details>
                    )}
                    <span className="flex items-center gap-1 text-xs"><CopyButton value={`${base}/pay/${inv.payToken}`} /> pay link</span>
                    {open && <ActionForm action={sendInvoiceLink.bind(null, b.slug, inv.id)} submit="Send to customer" pendingText="Sending…" className="flex items-center gap-1 [&_.btn]:py-1 [&_.btn]:text-xs [&_p]:text-xs"><span /></ActionForm>}
                    {open && (
                      <form action={voidInvoice.bind(null, b.slug, inv.id)}>
                        <button className="btn-ghost py-1 text-xs" title="Void invoice">Void</button>
                      </form>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <details>
        <summary className="cursor-pointer text-sm font-semibold text-accent">+ New invoice for this job</summary>
        <form action={createInvoice.bind(null, b.slug)} className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <input type="hidden" name="jobId" value={job.id} />
          <label className="field">Description<input className="input" name="description" placeholder="Progress payment #2" /></label>
          <label className="field">Amount before tax ($)
            <input className="input" name="amount" inputMode="decimal" defaultValue={summary.unbilled > 0 ? (summary.unbilled / 100).toFixed(2) : undefined} placeholder={cos.length ? "0 if only change orders" : undefined} required={!cos.length} />
            <span className="font-normal">{b.taxRate ? `+ ${b.taxLabel || "tax"} ${Number(b.taxRate)}% added` : "No tax set (Settings → Sales tax)"}{summary.unbilled > 0 ? ". Filled in with what's not billed yet." : ""}</span>
          </label>
          <label className="field">Terms
            <select className="input" name="terms" defaultValue="15">
              <option value="0">Due on receipt</option><option value="15">Net 15</option><option value="30">Net 30</option>
            </select>
          </label>
          {cos.length > 0 && (
            <fieldset className="field sm:col-span-2 lg:col-span-4">
              <legend className="mb-1">Approved change orders not invoiced yet</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-1">
                {cos.map((co) => (
                  <label key={co.id} className="flex items-center gap-1.5 font-normal text-ink"><input type="checkbox" name="changeOrderIds" value={co.id} defaultChecked /> {co.number} · {co.title} · {moneyExact(co.subtotal)}</label>
                ))}
              </div>
            </fieldset>
          )}
          <div className="flex flex-col justify-end gap-2">
            <button className="btn w-full" name="send" value="1" data-create-send>Create and send to customer</button>
            <button className="w-full text-xs text-accent hover:underline" data-create-only>Create without sending</button>
          </div>
        </form>
      </details>

      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
        {job.paidAt ? (
          job.paidManually && <form action={markJobPaid.bind(null, b.slug, job.id, false)}><button className="text-xs text-accent hover:underline">Untick Fully paid (work it out from the invoices again)</button></form>
        ) : (
          <form action={markJobPaid.bind(null, b.slug, job.id, true)}><button className="btn-ghost py-1 text-xs" title="For money taken outside Nucleus">Mark fully paid</button></form>
        )}
        <span className="text-xs text-muted">Fully paid ticks itself when the invoices cover the contract and are paid. Mark it by hand for money taken outside Nucleus.</span>
      </div>
    </section>
  );
}
