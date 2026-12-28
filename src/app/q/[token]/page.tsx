import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { monthlyFor, quoteChoices } from "@/lib/quote-options";
import { embedUrl, mediaList } from "@/lib/lead-media";
import { BeforeAfter } from "@/components/BeforeAfter";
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
  // The deposit is invoiced as soon as they accept: they can pay it straight from here.
  const [depositInv] = q.status === "accepted" && firstPay?.invoiceId
    ? await db.select({ payToken: schema.invoices.payToken, status: schema.invoices.status }).from(schema.invoices).where(eq(schema.invoices.id, firstPay.invoiceId))
    : [];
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

  // Good / Better / Best, pay over time, and why to choose this business (real reviews and past work).
  const choices = ["draft", "approved", "sent"].includes(q.status) && !q.revisesJob ? quoteChoices(q, b) : [];
  const monthly = monthlyFor(b, q.total);
  const site = b.site ?? {};
  const hidden = new Set(site.reviewImport?.hidden ?? []);
  const reviews = (site.reviews ?? []).filter((r) => r.text?.trim() && !(r.ext && hidden.has(r.ext)) && (r.rating == null || r.rating >= 4));
  const rated = reviews.filter((r) => r.rating);
  const avg = rated.length ? rated.reduce((n, r) => n + (r.rating ?? 0), 0) / rated.length : null;
  const shown = [...reviews].sort((a, z) => (z.rating ?? 5) - (a.rating ?? 5) || Math.abs(220 - a.text.length) - Math.abs(220 - z.text.length)).slice(0, 3);
  const pairs = await db
    .select({ before: schema.projectPhotos.id, after: schema.projectPhotos.pairId, caption: schema.projectPhotos.caption })
    .from(schema.projectPhotos)
    .where(and(eq(schema.projectPhotos.businessId, b.id), eq(schema.projectPhotos.kind, "before"), isNotNull(schema.projectPhotos.pairId)))
    .orderBy(desc(schema.projectPhotos.sortOrder), desc(schema.projectPhotos.createdAt))
    .limit(2);
  const trust = [
    site.yearsInBusiness ? `${site.yearsInBusiness}+ years in business` : null,
    site.insured ? "Fully insured" : null,
    site.license ? `Licensed (${site.license})` : null,
    site.warranty ? `Warranty: ${site.warranty}` : null,
    site.guaranteeDays ? `${site.guaranteeDays}-day satisfaction guarantee` : null,
  ].filter(Boolean) as string[];
  const proof = shown.length > 0 || pairs.length > 0 || trust.length > 0;
  const perMonth = (t: number) => monthlyFor(b, t);
  // Walkthrough photos and the personal video the team put on the quote; a picture per choice.
  const media = await mediaList(q.leadId, { onQuote: true });
  const video = media.find((m) => m.kind === "video");
  const homePhotos = media.filter((m) => m.kind === "photo").slice(0, 12);
  const choicePic = (i: number) => { const m = q.optionMedia?.[String(i)]; return m?.photo ? `/q/${token}/media/${m.photo}` : m?.visual ? `/q/${token}/visual/${m.visual}` : null; };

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
            {firstPay && <span className="mt-1 block font-normal">First payment: <b>{firstPay.label} of {moneyExact(firstPay.amount)}</b>, {firstPay.when.charAt(0).toLowerCase() + firstPay.when.slice(1)}. {depositInv && (depositInv.status === "sent" || depositInv.status === "partial") ? "" : " You'll get an invoice with how to pay."}</span>}
            {depositInv && (depositInv.status === "sent" || depositInv.status === "partial") && <a className="btn mt-2 inline-block" href={`/pay/${depositInv.payToken}`} data-pay-deposit>Pay the {firstPay!.label.toLowerCase()} now</a>}
          </div>
        )}
        {q.status === "declined" && <div className="card text-sm">This quote was declined. Questions? Contact {b.name}{b.phone ? ` at ${b.phone}` : ""}.</div>}
        {(expired || sp.expired) && q.status !== "accepted" && <div className="card border-bad/40 bg-bad/10 text-sm">This quote expired on {fmtDate(q.validUntil!)}. Contact {b.name} for an updated price.</div>}

        {video && q.status !== "declined" && (
          <section className="card space-y-2" data-quote-video>
            <h2 className="font-semibold">A quick hello from {b.name}</h2>
            {video.url ? (
              <iframe src={embedUrl(video.url) ?? undefined} className="aspect-video w-full rounded-lg" allow="encrypted-media; picture-in-picture" allowFullScreen title={`Video from ${b.name}`} />
            ) : (
              <video src={`/q/${token}/media/${video.id}`} controls playsInline preload="metadata" className="aspect-video w-full rounded-lg bg-black" />
            )}
          </section>
        )}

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

        {homePhotos.length > 0 && (
          <section className="card space-y-2" data-home-photos>
            <h2 className="font-semibold">Photos from our visit</h2>
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {homePhotos.map((m) => (
                <li key={m.id}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <a href={`/q/${token}/media/${m.id}`} target="_blank" rel="noreferrer"><img src={`/q/${token}/media/${m.id}`} alt={m.caption ?? "Photo from the visit"} className="aspect-square w-full rounded-lg object-cover" loading="lazy" /></a>
                  {m.caption && <p className="mt-0.5 text-xs text-muted">{m.caption}</p>}
                </li>
              ))}
            </ul>
          </section>
        )}

        {previews.length > 0 && (
          <section className="card space-y-3">
            <div>
              <h2 className="font-semibold">What it could look like</h2>
              <p className="text-xs text-muted">AI-generated illustrations from photos of your home, to help you picture the result. They aren&apos;t exact: colours, materials and details will follow the quote above.</p>
            </div>
            {previews.map((v) => (
              <BeforeAfter key={v.id} before={`/q/${token}/visual/${v.id}?v=before`} after={`/q/${token}/visual/${v.id}`} beforeLabel="Now" afterLabel="AI illustration" />
            ))}
          </section>
        )}

        {monthly && choices.length === 0 && q.status !== "accepted" && q.status !== "declined" && (
          <section className="card flex flex-wrap items-baseline justify-between gap-2" data-monthly>
            <div>
              <div className="font-semibold">Pay over time</div>
              <p className="text-xs text-muted">{monthly.note}</p>
            </div>
            <div className="text-right"><span className="text-xl font-semibold">about {moneyExact(monthly.amount)}</span><span className="text-sm text-muted">/month</span><div className="text-xs text-muted">{monthly.months} months at {monthly.apr}% APR</div></div>
          </section>
        )}

        {teamPreview && choices.length > 0 && (
          <section className="card space-y-2 text-sm" data-choices-preview>
            <div className="font-semibold">The customer chooses between</div>
            {choices.map((c) => <div key={c.index} className="flex items-center justify-between gap-2 rounded-lg border border-line p-2">{/* eslint-disable-next-line @next/next/no-img-element */}{choicePic(c.index) && <img src={choicePic(c.index)!} alt="" className="h-12 w-12 shrink-0 rounded object-cover" />}<span><b>{c.name}</b> · {c.index === -1 ? c.summary : c.summary || c.name}</span><span className="font-semibold">{moneyExact(c.total)}{perMonth(c.total) ? ` · ~${moneyExact(perMonth(c.total)!.amount)}/mo` : ""}</span></div>)}
          </section>
        )}

        {proof && q.status !== "declined" && (
          <section className="card space-y-4" data-quote-proof>
            <div>
              <h2 className="font-semibold">Why homeowners choose {b.name}</h2>
              {avg && <p className="text-sm text-muted"><span className="text-amber-500">{"★".repeat(Math.round(avg))}</span> {avg.toFixed(1)} from {rated.length} review{rated.length === 1 ? "" : "s"}</p>}
            </div>
            {trust.length > 0 && (
              <ul className="flex flex-wrap gap-2 text-xs">{trust.map((t) => <li key={t} className="rounded-full border border-line px-2.5 py-1">✓ {t}</li>)}</ul>
            )}
            {shown.length > 0 && (
              <ul className="space-y-3">
                {shown.map((r, i) => (
                  <li key={i} className="rounded-lg bg-bg p-3 text-sm">
                    {r.rating && <div className="text-amber-500" aria-label={`${r.rating} stars`}>{"★".repeat(Math.round(r.rating))}</div>}
                    <p>&ldquo;{r.text.length > 320 ? `${r.text.slice(0, 317).trim()}…` : r.text}&rdquo;</p>
                    <p className="mt-1 text-xs text-muted">{r.name}{r.city ? `, ${r.city}` : ""}{r.ext?.startsWith("google:") ? " · Google" : r.ext?.startsWith("facebook:") ? " · Facebook" : ""}</p>
                  </li>
                ))}
              </ul>
            )}
            {pairs.map((p) => (
              <BeforeAfter key={p.before} before={`/api/public/photos/${p.before}?w=960`} after={`/api/public/photos/${p.after}?w=960`} caption={p.caption ? `Past project: ${p.caption}` : "A past project"} />
            ))}
          </section>
        )}

        {open && !teamPreview && (
          <section className="card space-y-3">
            <form action={customerAcceptQuote.bind(null, token)} className="space-y-3" data-accept-form>
              {choices.length > 0 && (
                <fieldset className="space-y-2" data-choices>
                  <legend className="mb-1 text-sm font-semibold">Choose your option</legend>
                  {choices.map((c) => (
                    <label key={c.index} className="flex cursor-pointer items-start gap-3 rounded-lg border-2 border-line p-3 has-[:checked]:border-accent has-[:checked]:bg-accent/5">
                      <input type="radio" name="option" value={c.index} defaultChecked={c.index === -1} className="mt-1" />
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {choicePic(c.index) && <img src={choicePic(c.index)!} alt="" className="h-16 w-16 shrink-0 rounded-md object-cover" loading="lazy" />}
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-baseline justify-between gap-2"><span className="font-semibold">{c.name}</span><span className="font-semibold">{moneyExact(c.total)}</span></span>
                        <span className="block text-sm text-muted">{c.index === -1 ? c.summary : `Everything in ${choices[0].name}, plus: ${c.summary || c.name}`}</span>
                        {perMonth(c.total) && <span className="block text-xs text-muted">or about {moneyExact(perMonth(c.total)!.amount)}/month</span>}
                      </span>
                    </label>
                  ))}
                  {monthly && <p className="text-xs text-muted">Monthly amounts are estimates over {monthly.months} months at {monthly.apr}% APR. {monthly.note}</p>}
                </fieldset>
              )}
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
              <button className="btn w-full py-3 text-base" style={{ background: b.color }}>{choices.length ? "Accept my choice" : `Accept quote (${moneyExact(q.total)})`}</button>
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
