import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { providerFinished, providerSaveCrew, providerSaveDates, providerSendUpdate, providerSubmitPrice, providerTickItem } from "@/app/provider-actions";
import { ActionForm } from "@/components/ActionForm";
import { fmtYmd } from "@/lib/calendar";
import { fmtDateTime, moneyExact } from "@/lib/format";
import { payoutMethod, providerMoney, providerName } from "@/lib/providers";
import { prefsText } from "@/lib/schedule-confirm";

/*
 * A work provider's private page (/w/<token>), no login. Before the job: what to price, and their one
 * price. Once the customer accepts: the dates, their crew, the task list, updates to the office,
 * "work finished", and what they've been paid. Never shows the customer's name or contact details:
 * the office deals with the customer.
 */

export const metadata: Metadata = { title: "Your job", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const { providerJobs, workProviders, businesses, quotes, contacts, jobs, jobChecklistItems } = schema;
const day = (d: string) => fmtYmd(d, { weekday: "short", month: "short", day: "numeric" });

export default async function ProviderPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[a-f0-9]{32}$/.test(token)) notFound();
  const [row] = await db
    .select({ pj: providerJobs, p: workProviders, b: businesses })
    .from(providerJobs)
    .innerJoin(workProviders, eq(workProviders.id, providerJobs.providerId))
    .innerJoin(businesses, eq(businesses.id, providerJobs.businessId))
    .where(eq(providerJobs.token, token));
  if (!row || !row.p.active) notFound();
  const { pj, p, b } = row;
  const [q] = pj.quoteId ? await db.select({ q: quotes, c: contacts }).from(quotes).innerJoin(contacts, eq(contacts.id, quotes.contactId)).where(eq(quotes.id, pj.quoteId)) : [];
  const [job] = pj.jobId ? await db.select().from(jobs).where(eq(jobs.id, pj.jobId)) : [];
  // Job names end with the customer's surname ("Roof repair – Smith"): the provider gets the work, not the name.
  const title = q?.q.title ?? job?.name.split(" – ")[0] ?? "Job";
  const address = job?.address ?? ([q?.c.address, q?.c.city].filter(Boolean).join(", ") || null);
  const running = Boolean(job) && (pj.status === "awarded" || pj.status === "done");
  const items = running ? await db.select().from(jobChecklistItems).where(eq(jobChecklistItems.jobId, job!.id)).orderBy(asc(jobChecklistItems.position)) : [];
  const money = running ? await providerMoney(pj) : null;
  const office = `${b.name}${b.phone ? ` at ${b.phone}` : ""}`;
  const canPrice = !pj.usedAt && (pj.status === "requested" || pj.status === "quoted");

  return (
    <div className="min-h-screen bg-surface">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-3 px-4 py-3">
          <span className="font-semibold">{b.name}</span>
          {b.phone && <a href={`tel:${b.phone.replace(/[^\d+]/g, "")}`} className="text-sm font-medium text-muted hover:text-ink">{b.phone}</a>}
        </div>
      </header>
      <main className="mx-auto max-w-xl space-y-4 px-4 py-6">
        <p className="text-sm text-muted">For {providerName(p)}</p>
        {pj.status === "cancelled" && <div className="card text-sm" data-provider-state="cancelled">{b.name} isn&apos;t going ahead with this request. Questions? Contact {office}.</div>}

        <section className="card space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted">{running ? "Your job" : "Price request"}</div>
          <h1 className="text-xl font-semibold">{title}</h1>
          {address && <p className="text-sm">📍 {address}</p>}
          {pj.request && <p className="whitespace-pre-line text-sm">{pj.request}</p>}
        </section>

        {!running && pj.status !== "cancelled" && (
          canPrice ? (
            <section className="card space-y-3" data-provider-state="price">
              <h2 className="font-semibold">{pj.status === "quoted" ? "Your price (you can still change it)" : "Your price"}</h2>
              <ActionForm action={providerSubmitPrice.bind(null, token)} submit={pj.status === "quoted" ? "Update my price" : "Send my price"} pendingText="Sending…" className="space-y-3">
                <label className="field">Price for the whole job, before tax ($)<input name="price" className="input" inputMode="decimal" required defaultValue={pj.price != null ? (pj.price / 100).toFixed(2) : ""} placeholder="e.g. 4800" /></label>
                <label className="field">What your price includes<textarea name="included" className="input" rows={4} required maxLength={5000} defaultValue={pj.included ?? ""} placeholder="Labour, materials you supply, clean-up, warranty…" /></label>
                <label className="field">Working days it takes<input name="days" type="number" min={1} max={365} className="input w-32" defaultValue={pj.days ?? ""} /></label>
              </ActionForm>
              <p className="text-xs text-muted">One price for the work. {b.name} handles the customer, the invoicing and the payment, and pays you.</p>
            </section>
          ) : (
            <div className="card text-sm" data-provider-state="waiting">Thanks: your price of <b>{moneyExact(pj.price ?? 0)}</b> is with the customer. We&apos;ll let you know when they decide.</div>
          )
        )}

        {running && job && (
          <>
            {pj.status === "done" && <div className="card border-good/40 bg-good/10 text-sm font-medium" data-provider-state="done">You marked the work finished{pj.doneAt ? ` on ${fmtDateTime(pj.doneAt)}` : ""}. {b.name} will check it with the customer.</div>}
            {pj.status === "awarded" && <div className="card border-accent/40 bg-accent/10 text-sm" data-provider-state="awarded">The job is yours at <b>{moneyExact(pj.price ?? 0)}</b>. Set your dates and crew below, and keep the office posted. All contact with the customer goes through {b.name}.</div>}

            <section className="card space-y-3">
              <h2 className="font-semibold">When</h2>
              {prefsText(job) && <p className="text-sm">🗓️ The customer asked for: {prefsText(job)}{job.preferredNote ? ` (“${job.preferredNote}”)` : ""}</p>}
              {job.startDate && <p className="text-sm" data-provider-dates>Booked: <b>{day(job.startDate)}{job.endDate && job.endDate !== job.startDate ? ` to ${day(job.endDate)}` : ""}</b></p>}
              {pj.status === "awarded" && (
                <ActionForm action={providerSaveDates.bind(null, token)} submit={job.startDate ? "Change dates" : "Save dates"} pendingText="Saving…" className="flex flex-wrap items-end gap-2">
                  <label className="field">Start<input type="date" name="startDate" className="input" required defaultValue={job.startDate ?? job.preferredStart ?? ""} /></label>
                  <label className="field">Finish<input type="date" name="endDate" className="input" defaultValue={job.endDate ?? ""} /></label>
                </ActionForm>
              )}
            </section>

            <section className="card space-y-3">
              <h2 className="font-semibold">Your crew</h2>
              <ActionForm action={providerSaveCrew.bind(null, token)} submit="Save crew" pendingText="Saving…" className="space-y-2">
                <textarea name="crew" className="input w-full" rows={4} defaultValue={pj.crew.map((c) => [c.name, c.phone].filter(Boolean).join(" ")).join("\n")} placeholder={"One person per line, with their phone:\nAlex Martin 416 555 0100"} data-provider-crew />
              </ActionForm>
            </section>

            {items.length > 0 && (
              <section className="card space-y-2">
                <h2 className="font-semibold">Tasks ({items.filter((i) => i.doneAt).length}/{items.length} done)</h2>
                <ul className="divide-y divide-line">
                  {items.map((i) => (
                    <li key={i.id} className="flex items-start gap-3 py-2 text-sm">
                      <form action={providerTickItem.bind(null, token, i.id)}>
                        <button disabled={pj.status !== "awarded"} aria-label={i.doneAt ? `Mark ${i.label} not done` : `Mark ${i.label} done`} className={`mt-0.5 flex h-5 w-5 items-center justify-center rounded border ${i.doneAt ? "border-good bg-good text-white" : "border-line"}`} data-provider-task={i.doneAt ? "done" : "open"}>{i.doneAt ? "✓" : ""}</button>
                      </form>
                      <div className={i.doneAt ? "text-muted line-through" : ""}>
                        <div>{i.label}</div>
                        {i.detail && <div className="text-xs text-muted">{i.detail}</div>}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="card space-y-2">
              <h2 className="font-semibold">Send an update to the office</h2>
              <ActionForm action={providerSendUpdate.bind(null, token)} submit="Send" pendingText="Sending…" resetOnSuccess className="space-y-2">
                <textarea name="note" className="input w-full" rows={3} maxLength={2000} required placeholder="Progress, a question, something the customer needs to know…" />
              </ActionForm>
              {pj.status === "awarded" && (
                <form action={providerFinished.bind(null, token)} className="border-t border-line pt-3">
                  <button className="btn w-full" style={{ background: b.color }} data-provider-finished>The work is finished</button>
                  <p className="mt-1 text-xs text-muted">{b.name} checks it with the customer, then completes the job.</p>
                </form>
              )}
            </section>

            {money && (
              <section className="card space-y-2" data-provider-money>
                <h2 className="font-semibold">Your payments</h2>
                <table className="w-full text-sm">
                  <tbody>
                    <tr><td className="py-1 text-muted">Your price</td><td className="py-1 text-right">{moneyExact(money.price)}</td></tr>
                    {money.payouts.map((x) => <tr key={x.id}><td className="py-1 text-muted">Paid {day(x.paidOn)} · {payoutMethod(x.method)}{x.reference ? ` · ${x.reference}` : ""}</td><td className="py-1 text-right">−{moneyExact(x.amount)}</td></tr>)}
                    <tr className="border-t border-line font-semibold"><td className="py-1.5">Still to be paid</td><td className="py-1.5 text-right">{moneyExact(money.owed)}</td></tr>
                  </tbody>
                </table>
                <p className="text-xs text-muted">{b.name} collects from the customer and pays you. Questions about a payment: {office}.</p>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
