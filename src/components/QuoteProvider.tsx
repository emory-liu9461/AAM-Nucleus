import Link from "next/link";
import { cancelProviderRequest, requestProviderPrice, resendProviderLink, useProviderPrice } from "@/app/provider-actions";
import { ActionForm } from "@/components/ActionForm";
import { CopyField } from "@/components/CopyField";
import type { ProviderJob, Quote, WorkProvider } from "@/db/schema";
import { fmtDateTime, moneyExact } from "@/lib/format";
import { providerLink, providerName, STATUS_TEXT } from "@/lib/providers";

/*
 * Quote page: have an outside work provider do the job. Ask them for a price (they get a link),
 * then put their price into this quote as a cost; the margin goes on top as usual.
 */
export function QuoteProvider({ slug, q, row, providers, base }: { slug: string; q: Quote; row: { pj: ProviderJob; p: WorkProvider } | null; providers: WorkProvider[]; base: string }) {
  const editable = q.status === "draft" || q.status === "approved";
  if (!row && !editable) return null;
  const active = providers.filter((p) => p.active);
  const ask = (again: boolean) =>
    active.length ? (
      <ActionForm action={requestProviderPrice.bind(null, slug, q.id)} submit={again ? "Ask for a new price" : "Ask for their price"} pendingText="Sending…" className="mt-2 space-y-2">
        <label className="field">Work provider
          <select name="providerId" className="input" required defaultValue={row?.p.id ?? ""}>
            <option value="" disabled>Pick one</option>
            {active.map((p) => <option key={p.id} value={p.id}>{p.company}{p.trade ? ` (${p.trade})` : ""}</option>)}
          </select>
        </label>
        <label className="field">What to price (they see this, not your costs or the customer&apos;s details)
          <textarea name="request" className="input" rows={4} maxLength={5000} defaultValue={row?.pj.request ?? q.scope ?? ""} placeholder="The work, the rooms or areas, materials supplied or not…" />
        </label>
        <p className="text-xs text-muted">They get a private link by text and email to send one price. The job address goes with it.</p>
      </ActionForm>
    ) : (
      <p className="mt-2 text-sm text-muted">No work providers yet. <Link className="text-accent underline" href={`/b/${slug}/staff#providers`}>Add one on the Staff page</Link>.</p>
    );

  if (!row)
    return (
      <details className="card" data-quote-provider="none">
        <summary className="cursor-pointer text-sm font-semibold">🤝 Have a work provider do this job</summary>
        <p className="mt-2 text-sm text-muted">An outside company prices the work and brings their own crew. Their price goes into this quote as your cost; your margin goes on top. The customer deals with you and pays you, and you pay them.</p>
        {ask(false)}
      </details>
    );

  const { pj, p } = row;
  const inQuote = Boolean(pj.usedAt) && q.items.other.some((o) => o.description?.startsWith("Work by "));
  return (
    <section className="card space-y-3" data-quote-provider={pj.status}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="card-title mb-0">🤝 Work provider: {providerName(p)}</div>
          <p className="text-xs text-muted">{STATUS_TEXT[pj.status]}{pj.quotedAt ? ` · ${fmtDateTime(pj.quotedAt)}` : ""}</p>
        </div>
        {pj.price != null && <div className="text-right"><div className="text-lg font-semibold" data-provider-price>{moneyExact(pj.price)}</div><div className="text-xs text-muted">their price{pj.days ? ` · ${pj.days} day${pj.days === 1 ? "" : "s"}` : ""}</div></div>}
      </div>
      {pj.status === "requested" && <p className="text-sm">Waiting for their price. They were sent the link below.</p>}
      {pj.included && <div className="rounded-lg bg-bg p-3 text-sm"><div className="text-xs font-semibold text-muted">Their price includes</div><p className="whitespace-pre-line">{pj.included}</p></div>}
      {pj.status === "quoted" && editable && (
        inQuote
          ? <p className="text-sm text-good" data-provider-used>✓ Their price is in this quote as a cost line, with your margin on top. Check the total below, then approve.</p>
          : (
            <form action={useProviderPrice.bind(null, slug, q.id)} className="flex flex-wrap items-center gap-3">
              <button className="btn" data-use-provider-price>Use their price on this quote</button>
              <span className="text-xs text-muted">Replaces the quote&apos;s labour and travel with their price; materials and other costs stay. Your margin goes on top.</span>
            </form>
          )
      )}
      {pj.status === "awarded" && q.jobId && <p className="text-sm">The customer accepted: the job is theirs. <Link className="text-accent underline" href={`/b/${slug}/jobs/${q.jobId}#provider`}>Open the job</Link></p>}
      <details className="text-sm">
        <summary className="cursor-pointer text-accent">Their link</summary>
        <div className="mt-2 max-w-xl space-y-2">
          <CopyField value={providerLink(base, pj.token)} />
          <ActionForm action={resendProviderLink.bind(null, slug, pj.id)} submit="Send it to them again" pendingText="Sending…">{null}</ActionForm>
        </div>
      </details>
      {editable && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">Ask someone else, or change what to price</summary>
          {ask(true)}
          <form action={cancelProviderRequest.bind(null, slug, pj.id)} className="mt-2"><button className="text-xs text-muted hover:text-bad">Don&apos;t use a work provider on this quote</button></form>
        </details>
      )}
    </section>
  );
}
