import { removeJobCost } from "@/app/cost-actions";
import type { Costing } from "@/lib/job-costing";
import { moneyExact, pct } from "@/lib/format";
import { fmtYmd } from "@/lib/calendar";
import { ReceiptForm } from "./ReceiptForm";

const h1 = (h: number) => (Math.round(h * 10) / 10).toString();

/**
 * Receipts on a job (everyone on it adds them) and, for people who see financials, the job's
 * actual cost (materials + labour + other) against the quote's estimate and the price.
 */
export function JobCostCard({ slug, jobId, c, money, meId, manage, names, today }: { slug: string; jobId: string; c: Costing; money: boolean; meId: string; manage: boolean; names: Map<string, string>; today: string }) {
  const est = c.estimate;
  const line = (label: string, e: number | null, a: number, extra?: string) => {
    const diff = e == null ? null : a - e;
    return (
      <tr className="border-t border-line" key={label}>
        <td className="py-1 pr-2">{label}{extra && <div className="text-xs text-muted">{extra}</div>}</td>
        <td className="py-1 pr-2 text-right tabular-nums">{e == null ? "—" : moneyExact(e)}</td>
        <td className="py-1 pr-2 text-right font-medium tabular-nums">{moneyExact(a)}</td>
        <td className={`py-1 text-right tabular-nums ${diff != null && diff > 0 ? "text-bad" : diff != null && diff < 0 ? "text-good" : "text-muted"}`}>{diff == null || diff === 0 ? "—" : `${diff > 0 ? "+" : "−"}${moneyExact(Math.abs(diff))}`}</td>
      </tr>
    );
  };
  return (
    <div className="space-y-3">
      {money && (
        <div className="space-y-2" data-costing>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] text-sm">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="pb-1 font-medium">Cost</th>
                  <th className="pb-1 text-right font-medium">Planned</th>
                  <th className="pb-1 text-right font-medium">Actual</th>
                  <th className="pb-1 text-right font-medium">Over / under</th>
                </tr>
              </thead>
              <tbody>
                {line("Materials", est ? est.materials : null, c.materials, `${c.costs.filter((x) => x.kind === "material").length} receipt(s)${est && est.materials !== est.quotedMaterials ? ` · plan from the pick-up list (quote: ${moneyExact(est.quotedMaterials)})` : ""}`)}
                {line("Labour", est ? est.labour : null, c.labour, `${h1(c.labourHours)} crew hours booked${est?.hours ? ` (quote: ${h1(est.hours)} h)` : ""}`)}
                {line("Other", est ? est.other : null, c.other)}
                <tr className="border-t-2 border-line font-semibold" data-total>
                  <td className="py-1 pr-2">Total cost</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{est ? moneyExact(est.total) : "—"}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{moneyExact(c.total)}</td>
                  <td className={`py-1 text-right tabular-nums ${est && c.total > est.total ? "text-bad" : est && c.total < est.total ? "text-good" : "text-muted"}`}>{est && c.total !== est.total ? `${c.total > est.total ? "+" : "−"}${moneyExact(Math.abs(c.total - est.total))}` : "—"}</td>
                </tr>
              </tbody>
            </table>
          </div>
          {c.price > 0 && (
            <p className={`text-sm ${c.profit! < 0 ? "font-semibold text-bad" : ""}`} data-profit>
              Price {moneyExact(c.price)} · cost so far {moneyExact(c.total)} · profit {moneyExact(c.profit!)} ({pct(c.margin)} margin){est && est.total ? ` · quoted margin ${pct((c.price - est.total) / c.price)}` : ""}
            </p>
          )}
          {est && c.total > est.total && <p className="rounded-md border border-bad/40 bg-bad/5 p-2 text-xs text-bad" role="alert">This job is {moneyExact(c.total - est.total)} over its planned cost.</p>}
          {c.perPerson.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-accent">Labour by person</summary>
              <ul className="mt-1 space-y-0.5">
                {c.perPerson.map((p) => (
                  <li key={p.id}>
                    {p.name}: {h1(p.hours)} h booked ({h1(p.done)} h done) × {p.rate == null ? "no rate" : `${moneyExact(p.rate)}/h${p.ownRate ? "" : " (quote rate)"}`} = {moneyExact(p.cost)}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {c.missingRate.length > 0 && <p className="text-xs text-bad">No cost per hour for {c.missingRate.join(", ")}: their hours count as $0. Set it on <a className="underline" href={`/b/${slug}/staff`}>Crew</a>.</p>}
        </div>
      )}

      <div id="receipts" className="space-y-2">
        <div className="text-sm font-semibold">🧾 Receipts &amp; invoices{c.costs.length ? ` · ${moneyExact(c.materials + c.other)}` : ""}</div>
        {c.costs.length === 0 && <p className="text-xs text-muted">None yet. At a material pickup, photograph the receipt and add it here.</p>}
        <ul className="space-y-1.5">
          {c.costs.map((x) => (
            <li key={x.id} className="flex min-w-0 items-start gap-2 rounded-lg border border-line p-2" data-receipt>
              <div className="flex shrink-0 gap-1">
                {x.photoIds.map((p) => (
                  <a key={p} href={`/api/job-photos/${p}`} target="_blank" rel="noreferrer">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/job-photos/${p}`} alt="Receipt" className="h-12 w-12 rounded object-cover" loading="lazy" />
                  </a>
                ))}
              </div>
              <div className="min-w-0 flex-1 text-sm">
                <div><b>{moneyExact(x.amount)}</b> · {x.vendor ?? "Receipt"} <span className="text-xs text-muted">({x.kind === "material" ? "materials" : x.kind === "provider" ? "work provider payment" : "other"})</span></div>
                <div className="text-xs text-muted">{x.spentOn ? fmtYmd(x.spentOn, { month: "short", day: "numeric" }) : ""}{x.createdById ? ` · added by ${names.get(x.createdById) ?? "someone"}` : ""}{x.note ? ` · ${x.note}` : ""}</div>
              </div>
              {/* A provider payment is removed from the job's work provider card, so the payout goes too. */}
              {x.kind !== "provider" && (manage || x.createdById === meId) && (
                <form action={removeJobCost.bind(null, jobId, x.id)}><button className="text-xs text-bad hover:underline">Remove</button></form>
              )}
            </li>
          ))}
        </ul>
        <details className="rounded-lg border border-dashed border-line p-3">
          <summary className="cursor-pointer text-sm font-semibold text-accent">+ Add a receipt</summary>
          <div className="mt-2"><ReceiptForm slug={slug} jobId={jobId} today={today} /></div>
        </details>
      </div>
    </div>
  );
}
