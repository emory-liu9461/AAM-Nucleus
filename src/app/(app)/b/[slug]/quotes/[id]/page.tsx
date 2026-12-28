import { lastChannel } from "@/lib/today";
import Link from "next/link";
import { quoteReward, rewardText } from "@/lib/referrals";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { saveQuoteOptions } from "@/app/quote-actions";
import { monthlyFor, quoteChoices } from "@/lib/quote-options";
import { mediaList } from "@/lib/lead-media";
import { visualsFor } from "@/lib/visuals";
import { approveQuote, deleteQuote, invoicePayment, markQuoteSent, reopenQuote, saveQuote, sendQuote, travelEstimate, fixQuoteJob, splitJob, setQuoteAddress } from "@/app/quote-actions";
import { quotePlace } from "@/lib/quote-check";
import { ActionForm } from "@/components/ActionForm";
import { Badge } from "@/components/Badge";
import { CopyField } from "@/components/CopyField";
import { QuoteBuilder } from "@/components/QuoteBuilder";
import { suggestedScope } from "@/lib/checklist";
import { QuoteDocument } from "@/components/QuoteDocument";
import { joinWays, paymentWays } from "@/lib/payments";
import { cardPaymentsOn } from "@/lib/stripe";
import { ChangeOrders } from "@/components/ChangeOrders";
import { canSendChangeOrders, changeOrdersForJob, revisedTotal } from "@/lib/change-orders";
import { logoUrl } from "@/lib/site-defaults";
import { fmtDate, fmtDateTime, moneyExact } from "@/lib/format";
import { can, requireBusinessPage } from "@/lib/session";
import { paymentSchedule } from "@/lib/quote-math";
import { canApproveRevision, quoteSettings } from "@/lib/quotes";
import { quoteSendChecks } from "@/lib/quote-check";
import { QuoteChecks } from "@/components/QuoteChecks";
import { appBase } from "@/lib/twilio";
import { AskName } from "@/components/AskName";
import { QuoteProvider } from "@/components/QuoteProvider";
import { quoteProvider } from "@/lib/providers";

const { quotes, contacts, users } = schema;

export default async function QuotePage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const [{ slug, id }, { tab }] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { business: b, user } = await requireBusinessPage(slug, "view_financials");
  // Who's allowed to send quotes for this business (Team → Can send quotes).
  const senders = await db
    .select({ name: users.name })
    .from(users)
    .where(and(eq(users.canSendQuotes, true), eq(users.active, true), sql`(${users.role} = 'owner' or exists (select 1 from user_businesses ub where ub.user_id = ${users.id} and ub.business_id = ${b.id}))`));
  const [row] = await db.select({ q: quotes, c: contacts, approver: users.name }).from(quotes).innerJoin(contacts, eq(contacts.id, quotes.contactId)).leftJoin(users, eq(users.id, quotes.approvedById)).where(and(eq(quotes.id, id), eq(quotes.businessId, b.id)));
  if (!row) notFound();
  const { q, c } = row;
  const s = quoteSettings(b);
  const link = `${appBase(await headers())}/q/${q.token}`;
  const editable = q.status === "draft" || q.status === "approved";
  const hasScope = Boolean(q.scope?.trim());
  // No scope yet: start the box with a suggestion (specific labour lines, else the trade's scope steps) to check and save.
  const suggested = !hasScope && editable ? suggestedScope(b, q.items) : "";
  const lastSent = await lastChannel(c.id); // tick the way they last heard from us (both when we never have)
  const name = `${c.firstName} ${c.lastName}`.trim();
  const billIds = (q.paymentPlan?.stages ?? []).map((x) => x.invoiceId).filter((x): x is string => Boolean(x));
  const billed = new Map((billIds.length ? await db.select({ id: schema.invoices.id, number: schema.invoices.number, status: schema.invoices.status }).from(schema.invoices).where(inArray(schema.invoices.id, billIds)) : []).map((x) => [x.id, x]));
  // The quote's job, once: its price-change details, the job link, and whether it's missing or cancelled.
  const [theJob] = q.jobId ? await db.select({ id: schema.jobs.id, name: schema.jobs.name, number: schema.jobs.number, status: schema.jobs.status, closeout: schema.jobs.closeout, contractValue: schema.jobs.contractValue, address: schema.jobs.address }).from(schema.jobs).where(eq(schema.jobs.id, q.jobId)) : [];
  const revised = q.revisesJob ? theJob : undefined;
  const place = await quotePlace(q, theJob ? theJob.address : undefined);
  const mayApprove = canApproveRevision(user, q);
  // The margin and numbers, checked before the quote is approved and sent.
  const sendChecks = q.status === "draft" && hasScope && mayApprove ? await quoteSendChecks(b, q, place) : [];
  const sendOff = sendChecks.filter((x) => !x.ok).length;
  const sendBlocked = sendChecks.some((x) => !x.ok && x.blocks);
  const jobForLead = q.status === "accepted" && !q.jobId && q.leadId ? (await db.select({ id: schema.jobs.id }).from(schema.jobs).where(eq(schema.jobs.leadId, q.leadId)).limit(1))[0] : undefined;

  // An accepted quote should always have a live job; offer to make (or bring back) one if it doesn't.
  const ownJob = q.status === "accepted" && !q.revisesJob ? theJob : undefined;
  // Another accepted quote already holds this job (accepted on the same request before this was fixed).
  const sharedWith = q.status === "accepted" && !q.revisesJob && q.jobId
    ? (await db.select({ number: schema.quotes.number }).from(schema.quotes).where(and(eq(schema.quotes.jobId, q.jobId), eq(schema.quotes.status, "accepted"), eq(schema.quotes.revisesJob, false), sql`${schema.quotes.id} <> ${q.id}`)).limit(1))[0]
    : undefined;
  const reward = await quoteReward(q.id);
  // Pictures that can go with each Good / Better / Best choice: the request's photos and AI previews.
  const pics = q.leadId
    ? [
        ...(await mediaList(q.leadId)).filter((m) => m.kind === "photo").map((m, i) => ({ value: `photo:${m.id}`, label: `Photo ${i + 1}${m.caption ? `: ${m.caption}` : ""} (${fmtDate(m.createdAt)})` })),
        ...(await visualsFor({ leadId: q.leadId })).filter((v) => v.ok).map((v) => ({ value: `visual:${v.id}`, label: `AI preview: ${v.prompt.slice(0, 60)}` })),
      ]
    : [];
  const [provider, providerList] = await Promise.all([quoteProvider(q.id), db.select().from(schema.workProviders).where(eq(schema.workProviders.businessId, b.id)).orderBy(schema.workProviders.company)]);
  const needsAddress = ["draft", "approved"].includes(q.status) && !place;
  const jobMissing = q.status === "accepted" && !q.revisesJob && (!ownJob || (ownJob.status === "cancelled" && !ownJob.closeout));
  return (
    <div className="space-y-5">
      {q.autoDraftedAt && q.status === "draft" && (
        <section className="card border-accent/40 bg-accent/5 text-sm" data-auto-drafted>
          <b>🧾 Drafted automatically on {fmtDate(q.autoDraftedAt)}</b> from the job description, using your quote defaults (rates, materials, margin, travel). Check the scope and prices, change anything that&apos;s off, then approve and send it below. Nothing has gone to the customer.
        </section>
      )}
      {jobMissing && (
        <form action={fixQuoteJob.bind(null, b.slug, q.id)} className="card flex flex-wrap items-center justify-between gap-3 border-bad/50 bg-bad/5 text-sm" data-quote-no-job>
          <span><b>⚠️ This quote was accepted but {ownJob ? "its job was cancelled" : "no job was made"}.</b> Create the job to schedule and plan the work.</span>
          <button className="btn">{ownJob ? "Bring the job back" : "Create the job"}</button>
        </form>
      )}
      {needsAddress && (
        <ActionForm action={setQuoteAddress.bind(null, b.slug, q.id)} submit="Save address" pendingText="Saving…" className="card grid gap-2 border-amber-500/50 bg-amber-500/10 text-sm sm:grid-cols-[2fr_1fr]">
          <p className="sm:col-span-full" data-quote-needs-address>📍 <b>Where is the job?</b> You can build the quote now; the street address and town are needed before it&apos;s approved and sent. They&apos;re saved to the customer.</p>
          <label className="field">Street address *<input className="input" name="address" required minLength={3} maxLength={200} defaultValue={c.address ?? ""} placeholder="123 Main St" data-quote-address-street /></label>
          <label className="field">Town / city *<input className="input" name="city" required minLength={2} maxLength={100} defaultValue={c.city ?? ""} placeholder="Springfield" data-quote-address-city /></label>
        </ActionForm>
      )}
      {sharedWith && theJob && (
        <form action={splitJob.bind(null, b.slug, q.id)} className="card flex flex-wrap items-center justify-between gap-3 border-warn/50 bg-warn/5 text-sm" data-quote-shared-job>
          <span><b>⚠️ This quote shares job {theJob.number ?? "on the request"} with {sharedWith.number}.</b> It was accepted on the same request, so it updated that job instead of getting its own. If it&apos;s separate work, give it its own job; {theJob.number ?? "the shared job"} goes back to {sharedWith.number}&apos;s price.</span>
          <button className="btn">Make this its own job</button>
        </form>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          {revised ? <Link href={`/b/${b.slug}/jobs/${revised.id}#details`} className="text-sm text-muted hover:text-ink">← Job</Link> : q.leadId && <Link href={`/b/${b.slug}/leads/${q.leadId}`} className="text-sm text-muted hover:text-ink">← Lead</Link>}
          <h1 className="flex items-center gap-2 text-xl font-semibold">Quote {q.number} <Badge value={q.status} /></h1>
          <p className="text-sm text-muted">
            For <Link className="hover:underline" href={`/b/${b.slug}/contacts/${c.id}`}>{name || c.email || c.phone}</Link> · {moneyExact(q.total)}{q.taxAmount ? " incl. tax" : ""}
            {q.approvedAt ? ` · approved by ${row.approver ?? "a manager"} ${fmtDate(q.approvedAt)}` : ""}
            {q.sentAt ? ` · sent ${fmtDateTime(q.sentAt)}` : ""}{q.viewedAt ? ` · opened by the customer ${fmtDateTime(q.viewedAt)}` : ""}
            {q.acceptedAt ? ` · accepted ${fmtDateTime(q.acceptedAt)}` : ""}{q.declinedAt ? ` · declined ${fmtDateTime(q.declinedAt)}` : ""}
          </p>
        </div>
        <a className="btn-ghost" href={`/q/${q.token}?preview=1`} target="_blank" rel="noreferrer">Customer&apos;s quote page ↗</a>
      </div>

      <nav className="flex gap-1 text-sm">
        {[["", "Edit"], ["internal", "Internal version (our costs)"], ["external", "External version (for the customer)"]].map(([k, l]) => (
          <Link key={k} href={k ? `?tab=${k}` : "?"} className={`rounded-lg px-3 py-1.5 ${(tab ?? "") === k ? "border border-line bg-panel font-semibold" : "text-muted hover:text-ink"}`}>{l}</Link>
        ))}
      </nav>

      {reward && (
        <div className="card border-good/50 bg-good/5 text-sm" data-quote-referral={reward.status}>
          🎁 <b>Referral reward: {rewardText(reward)}</b> for referring {reward.referredName || "a customer"}{reward.status === "used" ? " (used: this quote was accepted)" : ", taken off this quote as its discount. It's used when they accept it; if this quote is declined or deleted it goes on their next one."}
        </div>
      )}
      {revised && (
        <div className="card border-accent/50 bg-accent/10 text-sm" data-revision>
          <span className="font-semibold text-accent">💲 Price change for {revised.name}</span>: the contract is {moneyExact(revised.contractValue)}; this quote makes it {moneyExact(q.price)}{q.status === "accepted" ? " (accepted, the contract is updated)" : ""}.
          {q.status !== "accepted" && " Change the lines below, then a manager approves it and it's sent to the customer. The job's contract changes once the customer accepts it."}
        </div>
      )}

      <QuoteProvider slug={b.slug} q={q} row={provider} providers={providerList} base={appBase(await headers())} />

      {(editable || (q.options?.length ?? 0) > 0) && !q.revisesJob && (() => {
        const choices = quoteChoices(q, b);
        const opts = q.options ?? [];
        const fin = (t: number) => monthlyFor(b, t);
        const picOf = (k: string) => { const m = q.optionMedia?.[k]; return m?.photo ? `photo:${m.photo}` : m?.visual ? `visual:${m.visual}` : ""; };
        const PicSelect = ({ k }: { k: string }) => pics.length ? (
          <label className="field">Picture <span className="font-normal text-muted">(optional)</span>
            <select className="input" name={`pic${k}`} defaultValue={picOf(k)}>
              <option value="">None</option>
              {pics.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </label>
        ) : null;
        return (
          <details className="card group space-y-3" open={opts.length > 0} data-quote-options>
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
              <span className="card-title mb-0">Options for the customer: Good / Better / Best{opts.length ? ` (${opts.length + 1} choices)` : ""}</span>
              <span className="text-muted transition-transform group-open:rotate-90" aria-hidden>›</span>
            </summary>
            <p className="text-sm text-muted">Offer up to two upgrades next to this quote, so the customer chooses between options instead of yes or no. Enter what each adds and its extra cost to you: it&apos;s priced with this quote&apos;s margin, discount and tax. The one they pick is added to the job.</p>
            {choices.length > 0 && (
              <ul className="grid gap-2 sm:grid-cols-3" data-option-prices>
                {choices.map((c) => (
                  <li key={c.index} className="rounded-lg border border-line p-2 text-sm">
                    <div className="font-semibold">{c.name}</div>
                    <div>{moneyExact(c.total)}{q.taxAmount ? " incl. tax" : ""}</div>
                    {fin(c.total) && <div className="text-xs text-muted">or about {moneyExact(fin(c.total)!.amount)}/month</div>}
                  </li>
                ))}
              </ul>
            )}
            {q.chosenOption != null && opts[q.chosenOption] && <p className="rounded-lg bg-good/10 p-2 text-sm text-good">The customer chose <b>{opts[q.chosenOption].name}</b>.</p>}
            {editable && (
              <ActionForm action={saveQuoteOptions.bind(null, b.slug, q.id)} submit="Save options" className="space-y-3">
                <div className="grid gap-2 sm:grid-cols-[16rem_1fr]">
                  <label className="field">Name for this quote as built<input className="input" name="base" maxLength={60} defaultValue={q.baseOptionName ?? ""} placeholder="Standard" /></label>
                  <PicSelect k="-1" />
                </div>
                {[0, 1].map((i) => (
                  <div key={i} className="grid gap-2 rounded-lg border border-line p-3 sm:grid-cols-[10rem_1fr_9rem]">
                    <label className="field">Upgrade {i + 1} name<input className="input" name={`name${i}`} maxLength={60} defaultValue={opts[i]?.name ?? ""} placeholder={i ? "Best" : "Better"} /></label>
                    <label className="field">What it adds<input className="input" name={`summary${i}`} maxLength={300} defaultValue={opts[i]?.summary ?? ""} placeholder={i ? "Premium materials, 10-year warranty" : "Upgraded materials, extra coat"} /></label>
                    <label className="field">Extra cost to you ($)<input className="input" name={`cost${i}`} type="number" min={0} step={1} defaultValue={opts[i]?.cost ?? ""} /></label>
                    <div className="sm:col-span-3"><PicSelect k={String(i)} /></div>
                  </div>
                ))}
                {pics.length === 0 && <p className="text-xs text-muted">To show a picture with each option (the material, or an AI preview of the finish), add photos or AI previews on the request first.</p>}
                <p className="text-xs text-muted">Leave a name empty to remove that upgrade. Changing the options on an approved quote sends it back for approval.</p>
              </ActionForm>
            )}
          </details>
        );
      })()}
      {/* Review → approve → send */}
      <section className="card space-y-3">
        <ol className="flex flex-wrap gap-2 text-xs">
          {[["draft", "1. Build"], ["approved", "2. Approved"], ["sent", "3. Sent"], ["accepted", "4. Accepted"]].map(([k, l], i) => {
            const order = ["draft", "approved", "sent", "accepted"];
            const reached = q.status === "declined" ? i <= 2 : order.indexOf(q.status) >= i;
            return <li key={k} className={`rounded-full border px-2.5 py-1 ${reached ? "border-accent bg-accent/10 font-semibold text-accent" : "border-line text-muted"}`}>{l}</li>;
          })}
          {q.status === "declined" && <li className="rounded-full border border-bad/40 bg-bad/10 px-2.5 py-1 font-semibold text-bad">Declined</li>}
        </ol>
        {q.status === "draft" && (
          <div className="flex flex-wrap items-center gap-3">
            {hasScope && !mayApprove ? (
              <>
                <button className="btn" disabled data-approve-other>Approve quote</button>
                <span className="text-sm text-muted">A price change is approved by another manager or an owner. Ask them to open this quote and approve it.</span>
              </>
            ) : hasScope ? (
              <div className="w-full space-y-2">
                <QuoteChecks checks={sendChecks} kind="quote" />
                <form action={approveQuote.bind(null, b.slug, q.id)} className="flex flex-wrap items-center gap-3">
                  {sendOff > 0 && !sendBlocked && (
                    <label className="flex w-full items-start gap-2 text-sm" data-ack-margin>
                      <input type="checkbox" name="ackChecks" required className="mt-0.5" />
                      <span>I&apos;ve checked {sendOff === 1 ? "this" : `these ${sendOff}`} and the quote is right as it is.</span>
                    </label>
                  )}
                  <button className="btn" disabled={sendBlocked} data-approve-quote>Approve quote</button>
                  <span className="text-sm text-muted">{sendBlocked ? "Fix the price first." : "Check the numbers, then approve. Only approved quotes can be sent."}</span>
                </form>
              </div>
            ) : (
              <>
                <button className="btn" disabled data-approve-blocked>Approve quote</button>
                <span className="text-sm text-bad" data-needs-scope>Add the scope of work (What&apos;s included) below and save the quote first: a quote can&apos;t go out without one.</span>
              </>
            )}
          </div>
        )}
        {(q.status === "approved" || q.status === "sent") && (
          <div className="space-y-3">
            {user.canSendQuotes ? (
              <>
                <ActionForm action={sendQuote.bind(null, b.slug, q.id)} submit={q.status === "sent" ? "Send again" : "Send to customer"} pendingText="Sending…" className="flex flex-wrap items-center gap-4"
                  confirm={`${q.status === "sent" ? "Send again" : "Send"} quote ${q.number} for ${moneyExact(q.total)} to ${name || "the customer"}?`}>
                  <AskName contact={c} />
                  <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="sms" defaultChecked={Boolean(c.phone) && lastSent !== "email"} /> Text {c.phone ?? ""}</label>
                  <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="email" defaultChecked={Boolean(c.email) && lastSent !== "sms"} /> Email {c.email ?? ""}</label>
                </ActionForm>
                <div className="max-w-xl"><CopyField value={link} /></div>
              </>
            ) : (
              <p className="rounded-lg bg-bg p-3 text-sm">
                {q.status === "sent" ? "Sent to the customer." : "Approved and ready to go."} Only {senders.length ? senders.map((x) => x.name).join(", ") : "people with permission"} can send quotes to customers (Team → Can send quotes).
              </p>
            )}
            <div className="flex flex-wrap gap-3 text-xs">
              {q.status === "approved" && user.canSendQuotes && <form action={markQuoteSent.bind(null, b.slug, q.id)}><button className="text-accent hover:underline">I sent the link myself: mark as sent</button></form>}
              {q.status === "approved" && <form action={reopenQuote.bind(null, b.slug, q.id)}><button className="text-muted hover:text-ink">Make changes (back to draft)</button></form>}
            </div>
          </div>
        )}
        {q.status === "accepted" && <p className="text-sm text-good">Accepted. The lead is Won and the job was created{q.jobId ? <> (<Link className="underline" href={`/b/${b.slug}/jobs/${q.jobId}`} data-quote-job-link>open job {theJob?.number ?? ""}</Link>)</> : ""}.</p>}
      </section>

      {q.status === "accepted" && (
        <section className="card space-y-2" id="billing">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="card-title mb-0">Payments</div>
            {(q.jobId || jobForLead) && <Link className="text-xs text-accent hover:underline" href={`/b/${b.slug}/jobs/${q.jobId ?? jobForLead!.id}#invoices`}>Invoices &amp; payments on the job →</Link>}
          </div>
          <p className="text-xs text-muted">The payment schedule the customer accepted. Bill each payment when it&apos;s due: it makes an invoice on the job for that share of the price, with tax added, due on receipt.</p>
          <ul className="space-y-1.5 text-sm">
            {paymentSchedule(q.total, q.paymentPlan ?? s.paymentPlan).map((p, i) => {
              const inv = p.invoiceId ? billed.get(p.invoiceId) : undefined;
              return (
                <li key={i} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-2" data-bill>
                  <span><b>{p.label}</b> ({Math.round(p.percent * 100) / 100}%) · {moneyExact(p.amount)} · <span className="text-muted">{p.when}</span></span>
                  {inv && inv.status !== "void" ? (
                    <Link className="text-xs text-good hover:underline" href={`/b/${b.slug}/invoices`}>✓ Invoice {inv.number} · {inv.status}</Link>
                  ) : can(user, "manage_invoices") && (q.jobId || jobForLead) ? (
                    <form action={invoicePayment.bind(null, b.slug, q.id, i)}><button className="btn-ghost text-xs">Create invoice</button></form>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {q.jobId && (
        <section className="card space-y-2" id="change-orders">
          <div className="card-title mb-0">Change orders</div>
          <p className="text-xs text-muted">Extras (or credits) the customer agreed to during the job. Approved ones add to the job&apos;s total and go on the next invoice.</p>
          <ChangeOrders jobId={q.jobId} list={await changeOrdersForJob(q.jobId)} canSend={canSendChangeOrders(user)} meId={user.id} b={b} c={c} totals={await revisedTotal(q.jobId)} />
        </section>
      )}

      {tab === "internal" || tab === "external" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <a className="btn" href={`/print/quote/${q.id}?v=${tab}`} target="_blank" rel="noreferrer">Print / save as PDF</a>
            <span className="text-sm text-muted">{tab === "internal" ? "Your costs, expenses and margin. Keep this one in-house." : "The scope of work and price the customer gets (same as their quote page)."}</span>
          </div>
          <QuoteDocument q={q} b={b} c={c} variant={tab} logo={logoUrl(b)} terms={s.terms} />
        </div>
      ) : (
      <QuoteBuilder
        // Reload the editor when the address (and so the travel) is set from outside it.
        key={place ?? "no-address"}
        action={saveQuote.bind(null, b.slug, q.id)}
        editable={editable}
        initial={{
          title: q.title, scope: q.scope?.trim() ? q.scope : suggested, items: q.items, marginType: q.marginType, marginValue: q.marginValue,
          discountType: q.discountType, discountValue: q.discountValue, includeTax: q.includeTax, validUntil: q.validUntil ?? "", estimatedDays: q.estimatedDays ? String(q.estimatedDays) : "",
          paymentPlan: q.paymentPlan ?? s.paymentPlan,
        }}
        payWays={joinWays(paymentWays(b, cardPaymentsOn(b)))}
        hourlyCost={s.hourlyCost}
        travelDefaults={{ perKm: s.perKm, minutes: s.travelMinutes, fuelUse: s.fuelUse ?? 0, fuelPrice: s.fuelPrice ?? 0, hasStart: Boolean(s.startAddress), settingsHref: `/b/${b.slug}/settings#quotes` }}
        jobAddress={q.items.travel?.to || place || [c.address, c.city, c.state].filter(Boolean).join(", ")}
        estimateTravel={editable ? travelEstimate.bind(null, b.slug, q.id) : undefined}
        priceList={s.materials ?? []}
        taxRate={Number(b.taxRate ?? 0)}
        taxLabel={b.taxLabel || "Tax"}
        scopeSuggested={Boolean(suggested)}
      />
      )}

      {editable && !tab && (
        <form action={deleteQuote.bind(null, b.slug, q.id)}>
          <button className="text-xs text-muted hover:text-bad">Delete this quote</button>
        </form>
      )}
    </div>
  );
}
