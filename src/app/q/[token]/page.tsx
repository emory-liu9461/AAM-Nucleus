import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { and, eq, isNotNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { customerAcceptQuote, customerDeclineQuote } from "@/app/quote-actions";
import { DAY_CHOICES, PREF_HOURS } from "@/lib/schedule-confirm";
import { hm12 } from "@/lib/checklist";
import { getSession } from "@/lib/session";
import { logoUrl } from "@/lib/site-defaults";
import { quoteSettings } from "@/lib/quotes";
import { fmtDate, moneyExact } from "@/lib/format";
import { QuoteDocument } from "@/components/QuoteDocument";
import { daysText, paymentSchedule, quoteDays } from "@/lib/quote-math";
import { changeOrdersForJob } from "@/lib/change-orders";

/* The customer's quote (/q/<token>): what's included, the price with tax, and Accept / Decline. */

export const metadata: Metadata = { title: "Your quote", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function CustomerQuote({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ preview?: string; expired?: string }> }) {
  const [{ token }, sp] = await Promise.all([params, searchParams]);
  if (!/^[a-f0-9]{32}$/.test(token)) notFound();
  const [row] = await db
    .select({ q: schema.quotes, b: schema.businesses, c: schema.contacts })
    .from(schema.quotes)
    .innerJoin(schema.businesses, eq(schema.businesses.id, schema.quotes.businessId))
    .innerJoin(schema.contacts, eq(schema.contacts.id, schema.quotes.contactId))
    .where(eq(schema.quotes.token, token));
  if (!row) notFound();
  const { q, b, c } = row;
  // Drafts are only visible to the team, as a preview.
  const session = sp.preview ? await getSession() : null;
  const teamPreview = Boolean(session?.businesses.some((x) => x.id === b.id));
  // Until it's sent (by someone allowed to), only the team can see it, as a preview.
  if ((q.status === "draft" || q.status === "approved") && !teamPreview) notFound();
  if (!teamPreview && !q.viewedAt && (q.status === "sent" || q.status === "approved")) await db.update(schema.quotes).set({ viewedAt: new Date() }).where(eq(schema.quotes.id, q.id));

  const today = new Date().toISOString().slice(0, 10);
  const expired = Boolean(q.validUntil && q.validUntil < today && (q.status === "sent" || q.status === "approved"));
  const open = q.status === "sent" && !expired;
  const s = quoteSettings(b);
  const [firstPay] = paymentSchedule(q.total, q.paymentPlan ?? s.paymentPlan);
  const logo = logoUrl(b);
  // Change orders on the job (sent or decided), with the project's revised total.
  const cos = q.jobId ? (await changeOrdersForJob(q.jobId)).filter((x) => x.status === "accepted" || x.status === "sent") : [];
  const approved = cos.filter((x) => x.status === "accepted").reduce((sum, x) => sum + x.amount, 0);
  // AI previews of the finished work that the team chose to show on the quote.
  const previews = q.leadId
    ? await db
        .select({ id: schema.workVisuals.id, prompt: schema.workVisuals.prompt })
        .from(schema.workVisuals)
        .where(and(eq(schema.workVisuals.leadId, q.leadId), eq(schema.workVisuals.onQuote, true), isNotNull(schema.workVisuals.afterMime)))
        .orderBy(schema.workVisuals.createdAt)
        .limit(6)
    : [];

  return (
    <div className="min-h-screen bg-surface">
      {teamPreview && <div className="bg-accent px-4 py-2 text-center text-sm font-medium text-white">Preview: this is what the customer sees{q.status === "draft" || q.status === "approved" ? " once the quote is sent" : ""}. Costs and margins are never shown.</div>}
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-3">
          <span className="font-semibold">{b.name}</span>
          {b.phone && <a href={`tel:${b.phone.replace(/[^\d+]/g, "")}`} className="text-sm font-medium text-muted hover:text-ink">{b.phone}</a>}
        </div>
      </header>
      <main className="mx-auto max-w-2xl space-y-4 px-4 py-6">
        {q.status === "accepted" && (
          <div className="card border-good/40 bg-good/10 text-sm font-medium" data-accepted>
            {q.revisesJob ? "Thank you! You accepted the updated price. Your project page shows the new total." : <>Thank you! You accepted this quote. We&apos;ll be in touch shortly to schedule the work.</>}
            {firstPay && <span className="mt-1 block font-normal">First payment: <b>{firstPay.label} of {moneyExact(firstPay.amount)}</b>, {firstPay.when.charAt(0).toLowerCase() + firstPay.when.slice(1)}. You&apos;ll get an invoice with how to pay.</span>}
          </div>
        )}
        {q.status === "declined" && <div className="card text-sm">This quote was declined. Questions? Contact {b.name}{b.phone ? ` at ${b.phone}` : ""}.</div>}
        {(expired || sp.expired) && q.status !== "accepted" && <div className="card border-bad/40 bg-bad/10 text-sm">This quote expired on {fmtDate(q.validUntil!)}. Contact {b.name} for an updated price.</div>}

        <QuoteDocument q={q} b={b} c={c} variant="external" logo={logo} terms={s.terms} />

        {cos.length > 0 && (
          <section className="card space-y-2">
            <h2 className="font-semibold">Change orders</h2>
            <table className="w-full text-sm">
              <tbody>
                {cos.map((x) => (
                  <tr key={x.id} className="border-b border-line last:border-0">
                    <td className="py-1.5">
                      <div className="font-medium">{x.number} · {x.title}</div>
                      <div className="text-xs text-muted">{x.status === "accepted" ? `Approved${x.signedName ? ` by ${x.signedName}` : ""}` : <a className="text-accent underline" href={`/co/${x.token}`}>Waiting for your approval</a>}</div>
                    </td>
                    <td className="py-1.5 text-right align-top">{moneyExact(x.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex justify-between border-t border-line pt-2 text-sm">
              <span>Quote {moneyExact(q.total)}{approved ? ` + approved changes ${moneyExact(approved)}` : ""}</span>
              <span className="font-semibold">Revised total {moneyExact(q.total + approved)}</span>
            </div>
          </section>
        )}

        {previews.length > 0 && (
          <section className="card space-y-3">
            <div>
              <h2 className="font-semibold">What it could look like</h2>
              <p className="text-xs text-muted">AI-generated illustrations from photos of your home, to help you picture the result. They aren&apos;t exact: colours, materials and details will follow the quote above.</p>
            </div>
            {previews.map((v) => (
              <figure key={v.id} className="space-y-1">
                <div className="grid grid-cols-2 gap-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/q/${token}/visual/${v.id}?v=before`} alt="Your home now" className="aspect-[4/3] w-full rounded-lg object-cover" loading="lazy" />
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/q/${token}/visual/${v.id}`} alt="AI preview of the finished work" className="aspect-[4/3] w-full rounded-lg object-cover" loading="lazy" />
                </div>
                <figcaption className="grid grid-cols-2 gap-2 text-xs text-muted"><span>Now</span><span>After (AI illustration)</span></figcaption>
              </figure>
            ))}
          </section>
        )}

        {open && !teamPreview && (
          <section className="card space-y-3">
            <form action={customerAcceptQuote.bind(null, token)} className="space-y-3" data-accept-form>
              {!q.revisesJob && (
                <fieldset className="space-y-2 rounded-lg border border-line p-3" data-prefs>
                  <legend className="px-1 text-sm font-semibold">When would you like the work done?</legend>
                  {quoteDays(q) && <p className="rounded bg-bg px-2 py-1 text-sm" data-prefs-days>⏱️ The work takes {daysText(quoteDays(q)!)}.</p>}
                  <p className="text-xs text-muted">We&apos;ll plan around this and send you the schedule to confirm before anything is booked.</p>
                  <label className="field">Preferred start date
                    <input type="date" name="preferredStart" className="input" min={new Date().toISOString().slice(0, 10)} />
                  </label>
                  <label className="field">Which days suit you?
                    <select name="preferredDays" className="input" defaultValue="weekdays">{DAY_CHOICES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="field">Crew can start from
                      <select name="preferredFrom" className="input" defaultValue="08:00"><option value="">Any time</option>{PREF_HOURS.map((t) => <option key={t} value={t}>{hm12(t)}</option>)}</select>
                    </label>
                    <label className="field">Finish by
                      <select name="preferredTo" className="input" defaultValue="17:00"><option value="">Any time</option>{PREF_HOURS.map((t) => <option key={t} value={t}>{hm12(t)}</option>)}</select>
                    </label>
                  </div>
                  <label className="field">Anything else about timing? <span className="font-normal text-muted">(optional)</span>
                    <textarea name="preferredNote" rows={2} className="input" maxLength={500} placeholder="e.g. Not the week of Jan 12. The dog is home on Fridays." />
                  </label>
                </fieldset>
              )}
              <button className="btn w-full py-3 text-base" style={{ background: b.color }}>Accept quote ({moneyExact(q.total)})</button>
            </form>
            <p className="text-center text-xs text-muted">By accepting you agree to the price and terms above.{q.revisesJob ? "" : " We'll send you the planned schedule to confirm."}</p>
            <details className="text-sm">
              <summary className="cursor-pointer text-center text-muted">Not right for you?</summary>
              <form action={customerDeclineQuote.bind(null, token)} className="mt-2 space-y-2">
                <textarea name="reason" rows={2} className="input w-full" placeholder="Optional: let us know why (price, timing, scope…)" />
                <button className="btn-ghost w-full">Decline quote</button>
              </form>
            </details>
          </section>
        )}

        <p className="text-center text-xs text-muted">Questions? Contact {b.name}{b.phone ? ` at ${b.phone}` : ""}{b.email ? ` or ${b.email}` : ""}.</p>
      </main>
    </div>
  );
}
