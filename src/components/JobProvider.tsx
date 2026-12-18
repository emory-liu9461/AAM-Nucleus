import { recordPayout, removePayout, reopenProviderJob, resendProviderLink, setProviderPrice } from "@/app/provider-actions";
import { ActionForm } from "@/components/ActionForm";
import { CopyField } from "@/components/CopyField";
import type { ProviderJob, WorkProvider } from "@/db/schema";
import { fmtYmd } from "@/lib/calendar";
import { fmtDateTime, moneyExact } from "@/lib/format";
import { PAYOUT_METHODS, payoutMethod, providerLink, providerName, STATUS_TEXT, type providerMoney } from "@/lib/providers";

/*
 * Job page: the outside work provider doing this job. What they're doing, and the money: what the
 * customer has paid us, what we owe them, and the payouts we've made (recorded by hand).
 */
export function JobProvider({ slug, pj, p, money, base, canPay, today }: { slug: string; pj: ProviderJob; p: WorkProvider; money: Awaited<ReturnType<typeof providerMoney>>; base: string; canPay: boolean; today: string }) {
  const day = (d: string) => fmtYmd(d, { month: "short", day: "numeric", year: "numeric" });
  return (
    <section className="card space-y-4" id="provider" data-job-provider={pj.status}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="card-title mb-0">🤝 Done by {providerName(p)}</div>
          <p className="text-xs text-muted">
            {STATUS_TEXT[pj.status]}{pj.doneAt ? ` · ${fmtDateTime(pj.doneAt)}` : ""}
            {p.phone && <> · <a className="hover:underline" href={`tel:${p.phone.replace(/[^\d+]/g, "")}`}>{p.phone}</a></>}
            {p.email && <> · <a className="hover:underline" href={`mailto:${p.email}`}>{p.email}</a></>}
          </p>
        </div>
        {pj.status === "done" && <form action={reopenProviderJob.bind(null, slug, pj.id)}><button className="btn-ghost text-xs">Not finished: reopen for them</button></form>}
      </div>
      {pj.status === "done" && <p className="rounded-lg border border-good/40 bg-good/10 p-2 text-sm">They marked the work finished. Check it, then complete the job with the customer as usual.</p>}
      <div className="text-sm">
        <span className="text-xs font-semibold uppercase text-muted">Their crew</span>
        {pj.crew.length ? <ul className="mt-1 flex flex-wrap gap-1.5" data-provider-crew-list>{pj.crew.map((c, k) => <li key={k} className="rounded-full border border-line px-2 py-0.5">{c.name}{c.phone ? ` · ${c.phone}` : ""}</li>)}</ul> : <p className="text-muted">Not listed yet.</p>}
      </div>

      {(pj.price == null || canPay) && (
        <details open={pj.price == null} className="text-sm">
          <summary className="cursor-pointer font-medium text-accent">{pj.price == null ? "💲 What are you paying them? Enter their price" : "Change their price"}</summary>
          <ActionForm action={setProviderPrice.bind(null, slug, pj.id)} submit="Save price" pendingText="Saving…" className="mt-2 flex flex-wrap items-end gap-2" closeDetails>
            <label className="field">Their price for the job ($, before tax)<input name="price" className="input" inputMode="decimal" required defaultValue={pj.price != null ? (pj.price / 100).toFixed(2) : ""} data-provider-set-price /></label>
          </ActionForm>
        </details>
      )}
      <div className="grid gap-2 text-sm sm:grid-cols-4" data-provider-money>
        <div className="rounded-lg bg-bg p-2"><div className="text-xs text-muted">Customer paid you</div><div className="font-semibold">{moneyExact(money.customerPaid)}</div><div className="text-xs text-muted">of {moneyExact(money.customerBilled)} billed</div></div>
        <div className="rounded-lg bg-bg p-2"><div className="text-xs text-muted">Their price</div><div className="font-semibold">{moneyExact(money.price)}</div></div>
        <div className="rounded-lg bg-bg p-2"><div className="text-xs text-muted">Paid to them</div><div className="font-semibold">{moneyExact(money.paidOut)}</div></div>
        <div className={`rounded-lg p-2 ${money.owed ? "bg-amber-500/10" : "bg-good/10"}`}><div className="text-xs text-muted">Still owed to them</div><div className="font-semibold" data-provider-owed>{moneyExact(money.owed)}</div></div>
      </div>
      {money.owed > 0 && money.customerPaid < money.paidOut + money.owed && (
        <p className="text-xs text-muted">The customer has paid {moneyExact(money.customerPaid)} so far. Paying them more than that means paying before you&apos;re paid.</p>
      )}

      {money.payouts.length > 0 && (
        <ul className="divide-y divide-line text-sm">
          {money.payouts.map((x) => (
            <li key={x.id} className="flex items-center justify-between gap-2 py-1.5">
              <span>{day(x.paidOn)} · {payoutMethod(x.method)}{x.reference ? ` · ${x.reference}` : ""}</span>
              <span className="flex items-center gap-3"><b>{moneyExact(x.amount)}</b>{canPay && <form action={removePayout.bind(null, slug, x.id)}><button className="text-xs text-muted hover:text-bad" aria-label="Remove payout">✕</button></form>}</span>
            </li>
          ))}
        </ul>
      )}

      {canPay && money.owed > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-accent" data-record-payout>💸 Record a payment to {providerName(p)}</summary>
          <ActionForm action={recordPayout.bind(null, slug, pj.id)} submit="Record payment" pendingText="Saving…" className="mt-2 grid gap-2 sm:grid-cols-4" closeDetails>
            <label className="field">Amount ($)<input name="amount" className="input" inputMode="decimal" required defaultValue={(money.owed / 100).toFixed(2)} /></label>
            <label className="field">Paid on<input type="date" name="paidOn" className="input" defaultValue={today} /></label>
            <label className="field">How<select name="method" className="input" defaultValue="etransfer">{PAYOUT_METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label className="field">Reference<input name="reference" className="input" maxLength={200} placeholder="Cheque #, e-Transfer code" /></label>
          </ActionForm>
          <p className="mt-1 text-xs text-muted">Recorded here and added to the job&apos;s costs. Nucleus doesn&apos;t send the money: pay them the usual way.</p>
        </details>
      )}

      <details className="text-sm">
        <summary className="cursor-pointer text-muted">Their link (dates, crew, tasks, updates, payments)</summary>
        <div className="mt-2 max-w-xl space-y-2">
          <CopyField value={providerLink(base, pj.token)} />
          <ActionForm action={resendProviderLink.bind(null, slug, pj.id)} submit="Send it to them again" pendingText="Sending…">{null}</ActionForm>
        </div>
      </details>
    </section>
  );
}
