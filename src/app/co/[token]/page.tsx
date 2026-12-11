import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { customerAcceptChangeOrder, customerDeclineChangeOrder } from "@/app/change-order-actions";
import { revisedTotal } from "@/lib/change-orders";
import { fmtDateTime, moneyExact } from "@/lib/format";
import { fullName, jobLabel } from "@/lib/names";

/* The customer's change order (/co/<token>): what changed, the price, and approve (type your name) or decline. */

export const metadata: Metadata = { title: "Change order", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function CustomerChangeOrder({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ here?: string; name?: string }> }) {
  const [{ token }, sp] = await Promise.all([params, searchParams]);
  if (!/^[a-f0-9]{32}$/.test(token)) notFound();
  const [row] = await db
    .select({ co: schema.changeOrders, b: schema.businesses, job: schema.jobs, c: schema.contacts })
    .from(schema.changeOrders)
    .innerJoin(schema.businesses, eq(schema.businesses.id, schema.changeOrders.businessId))
    .innerJoin(schema.jobs, eq(schema.jobs.id, schema.changeOrders.jobId))
    .innerJoin(schema.contacts, eq(schema.contacts.id, schema.jobs.contactId))
    .where(eq(schema.changeOrders.token, token));
  // Only change orders that were sent (or have been decided) are shown.
  if (!row || row.co.status === "proposed") notFound();
  const { co, b, job, c } = row;
  const totals = await revisedTotal(job.id);
  const credit = co.subtotal < 0;
  const after = totals.total != null && co.status === "sent" ? totals.total + co.amount : totals.total;

  return (
    <div className="min-h-screen bg-surface">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-3 px-4 py-3">
          <span className="font-semibold">{b.name}</span>
          {b.phone && <a href={`tel:${b.phone.replace(/[^\d+]/g, "")}`} className="text-sm font-medium text-muted hover:text-ink">{b.phone}</a>}
        </div>
      </header>
      <main className="mx-auto max-w-xl space-y-4 px-4 py-6">
        {co.status === "accepted" && <div className="card border-good/40 bg-good/10 text-sm font-medium">Approved{co.signedName ? ` by ${co.signedName}` : ""}{co.decidedAt ? ` on ${fmtDateTime(co.decidedAt)}` : ""}. Thank you! It&apos;s been added to your project.</div>}
        {co.status === "declined" && <div className="card text-sm">This change order was declined. Questions? Contact {b.name}{b.phone ? ` at ${b.phone}` : ""}.</div>}
        {co.status === "void" && <div className="card text-sm">This change order was withdrawn by {b.name}.</div>}

        <section className="card space-y-3">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-muted">Updated quote · change order {co.number}</div>
            <h1 className="text-xl font-semibold">{co.title}</h1>
            <p className="text-sm text-muted">{[fullName(c) && `For ${fullName(c)}`, jobLabel(job.name, b.trade)].filter(Boolean).join(" · ")}</p>
          </div>
          {co.description && <p className="whitespace-pre-wrap text-sm">{co.description}</p>}
          <table className="w-full text-sm">
            <tbody>
              <tr><td className="py-1 text-muted">{credit ? "Credit" : "Added work"}</td><td className="py-1 text-right">{moneyExact(co.subtotal)}</td></tr>
              {co.taxAmount !== 0 && <tr><td className="py-1 text-muted">{co.taxLabel}</td><td className="py-1 text-right">{moneyExact(co.taxAmount)}</td></tr>}
              <tr className="border-t border-line font-semibold"><td className="py-1.5">This change</td><td className="py-1.5 text-right">{moneyExact(co.amount)}</td></tr>
              {totals.quoteTotal != null && (
                <>
                  <tr><td className="pt-3 text-muted">Original quote</td><td className="pt-3 text-right text-muted">{moneyExact(totals.quoteTotal)}</td></tr>
                  {after != null && <tr><td className="text-muted">Project total {co.status === "sent" ? "if approved" : "now"}</td><td className="text-right font-medium">{moneyExact(after)}</td></tr>}
                </>
              )}
            </tbody>
          </table>
        </section>

        {co.status === "sent" && (
          <section className="card space-y-3">
            <form action={customerAcceptChangeOrder.bind(null, token)} className="space-y-2">
              <label className="block text-sm font-medium">
                Type your full name to approve
                <input name="name" required minLength={2} maxLength={120} autoComplete="name" className="input mt-1 w-full" placeholder={fullName(c) || "Your name"} />
              </label>
              {sp.name && <p className="text-sm text-bad">Please type your name to approve.</p>}
              <button className="btn w-full py-3 text-base" style={{ background: b.color }}>Approve change ({moneyExact(co.amount)})</button>
              <p className="text-xs text-muted">By approving, you agree to this change to your project and its price. {sp.here ? "You can hand the phone back once you've approved." : ""}</p>
            </form>
            <details>
              <summary className="cursor-pointer text-sm text-muted">Decline</summary>
              <form action={customerDeclineChangeOrder.bind(null, token)} className="mt-2 space-y-2">
                <textarea name="reason" rows={2} className="input w-full" placeholder="Optional: let us know why" />
                <button className="btn-ghost">Decline this change</button>
              </form>
            </details>
          </section>
        )}
      </main>
    </div>
  );
}
