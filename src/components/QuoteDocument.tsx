import type { Business, Contact, Quote } from "@/db/schema";
import { LABOUR_KINDS, ON_SITE, daysText, kindOf, paymentSchedule, quoteDays, quoteTotals, suggestDays } from "@/lib/quote-math";
import { quoteSettings } from "@/lib/quotes";
import { joinWays, paymentWays } from "@/lib/payments";
import { cardPaymentsOn } from "@/lib/stripe";
import { fmtDate, moneyExact } from "@/lib/format";
import { fullName, shownTitle } from "@/lib/names";

/*
 * A quote as a document, in two versions:
 *   internal: our costs and expenses (labour, materials, other), profit, margin. Never shown to customers.
 *   external: the scope of work, materials included, price, discount, tax and total (the customer's quote).
 */

const d = (dollars: number) => moneyExact(Math.round(dollars * 100));

export function QuoteDocument({ q, b, c, variant, logo, terms }: { q: Quote; b: Business; c: Contact; variant: "internal" | "external"; logo: string | null; terms?: string | null }) {
  const name = fullName(c) || (variant === "internal" ? "" : c.phone ?? "");
  const address = [c.address, c.city, c.zip].filter(Boolean).join(", ");
  const t = quoteTotals(q.items, { marginType: q.marginType, marginValue: q.marginValue, discountType: q.discountType, discountValue: q.discountValue, includeTax: false, taxRate: 0 }); // costs, profit and discount; tax comes from the saved quote
  const materials = q.items.materials.filter((m) => m.name || m.qty);
  const plan = q.paymentPlan ?? quoteSettings(b).paymentPlan;
  const pays = paymentSchedule(q.total, plan);
  const ways = joinWays(paymentWays(b, cardPaymentsOn(b)));
  const payment = (
    <section data-payment-schedule>
      <h2 className="mb-1 font-semibold">Payment schedule</h2>
      <table className="w-full text-left">
        <tbody>
          {pays.map((p, i) => (
            <tr key={i} className="border-b border-line/60">
              <td className="py-1 pr-2 font-medium">{p.label} <span className="font-normal text-muted">({Math.round(p.percent * 100) / 100}%)</span></td>
              <td className="py-1 pr-2 text-muted">{p.when}</td>
              <td className="py-1 text-right font-semibold">{moneyExact(p.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {q.taxAmount > 0 && <p className="mt-1 text-xs text-muted">Amounts include {q.taxLabel ?? "tax"}.</p>}
      {ways && <p className="mt-1 text-xs">Ways to pay: {ways}.</p>}
      {plan.note && <p className="mt-1 text-xs">{plan.note}</p>}
    </section>
  );

  return (
    <article className="quote-doc space-y-5 rounded-xl border border-line bg-white p-6 text-sm text-ink print:border-0 print:p-0">
      {variant === "internal" && (
        <div className="rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-bad">Internal: our costs and margin. Do not send to the customer.</div>
      )}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {logo ? <img src={logo} alt={b.name} className="h-12 w-auto max-w-[260px] object-contain object-left" /> : <div className="text-lg font-bold">{b.name}</div>}
          <div className="mt-2 text-xs text-muted">{[b.phone, b.email, b.domain].filter(Boolean).join(" · ")}</div>
        </div>
        <div className="text-right">
          <div className="text-xs uppercase tracking-wide text-muted">{variant === "internal" ? "Job costing" : "Quote"}</div>
          <div className="text-lg font-bold">{q.number}</div>
          <div className="text-xs text-muted">{fmtDate(q.createdAt)}{q.validUntil ? ` · valid until ${fmtDate(q.validUntil)}` : ""}</div>
        </div>
      </header>

      <section className="grid gap-4 sm:grid-cols-2">
        <div>
          <div className="text-xs uppercase tracking-wide text-muted">{variant === "internal" ? "Customer" : "Prepared for"}</div>
          <div className="font-semibold">{name || "Customer"}</div>
          {address && <div className="text-muted">{address}</div>}
          {variant === "internal" && <div className="text-muted">{[c.phone, c.email].filter(Boolean).join(" · ")}</div>}
        </div>
        <div>
          <div className="text-xs uppercase tracking-wide text-muted">Project</div>
          <div className="font-semibold">{shownTitle(q.title, b.trade)}</div>
          {quoteDays(q) && <div className="text-muted" data-quote-days={quoteDays(q)}>Time to complete: {daysText(quoteDays(q)!)}</div>}
        </div>
      </section>

      {q.scope && (
        <section>
          <h2 className="mb-1 font-semibold">Scope of work</h2>
          <p className="whitespace-pre-line">{q.scope}</p>
        </section>
      )}

      {variant === "internal" ? (
        <>
          <HoursTable q={q} b={b} t={t} />
          {q.items.travel && (
            <Table
              title={`Travel (vehicle; driving time is in the hours above) · ${q.items.travel.trips} round trip${q.items.travel.trips === 1 ? "" : "s"}, ${q.items.travel.minutes} min and ${q.items.travel.km} km each way${q.items.travel.to ? ` to ${q.items.travel.to}` : ""}`}
              head={["", "Quantity", "Rate", "Cost"]}
              rows={[
                ["Vehicle", `${Math.round(t.travelKm)} km`, `${d(q.items.travel.perKm)}/km`, moneyExact(t.wear)],
                ...(t.fuel > 0 ? [["Fuel", `${Math.round(t.litres * 10) / 10} L (${q.items.travel.fuelUse} L/100 km)`, `${d(q.items.travel.fuelPrice ?? 0)}/L`, moneyExact(t.fuel)]] : []),
              ]}
              total={moneyExact(t.vehicle)}
            />
          )}
          <Table
            title="Materials"
            head={["Item", "Units", "Unit", "Cost / unit", "Cost"]}
            rows={materials.map((m) => [m.name, String(m.qty), m.unit, d(m.unitCost), d(m.qty * m.unitCost)])}
            total={moneyExact(t.materials)}
          />
          {q.items.other.length > 0 && (
            <Table title="Other expenses" head={["Expense", "Cost"]} rows={q.items.other.map((o) => [o.description || "Other", d(o.amount)])} total={moneyExact(t.other)} />
          )}
          <section className="ml-auto max-w-sm space-y-1">
            <Sum k="Total cost" v={moneyExact(t.cost)} strong />
            <Sum k={`Profit (${t.marginPct.toFixed(1)}% margin · ${t.markupPct.toFixed(1)}% markup)`} v={moneyExact(t.profit)} tone={t.profit < 0 ? "bad" : "good"} />
            <div className="border-t border-line pt-1" />
            {t.discount > 0 && <Sum k="Price before discount" v={moneyExact(t.listPrice)} />}
            {t.discount > 0 && <Sum k={`Discount${q.discountType === "percent" ? ` (${Number(q.discountValue)}%)` : ""}`} v={`− ${moneyExact(t.discount)}`} />}
            <Sum k="Price" v={moneyExact(q.price)} strong />
            {q.taxAmount > 0 && <Sum k={q.taxLabel ?? "Tax"} v={moneyExact(q.taxAmount)} />}
            <Sum k={q.taxAmount ? "Customer pays (incl. tax)" : "Customer pays"} v={moneyExact(q.total)} big />
          </section>
          {payment}
        </>
      ) : (
        <>
          {materials.length > 0 && (
            <section>
              <h2 className="mb-1 font-semibold">Materials included</h2>
              <ul className="list-disc pl-5 text-muted">
                {materials.map((m, i) => <li key={i}>{m.name}{m.qty ? ` (${m.qty}${m.unit ? ` ${m.unit}${m.qty === 1 ? "" : "s"}` : ""})` : ""}</li>)}
              </ul>
            </section>
          )}
          <section className="ml-auto max-w-sm space-y-1">
            {q.discount > 0 && <Sum k="Price" v={moneyExact(q.listPrice)} />}
            {q.discount > 0 && <Sum k={`Discount${q.discountType === "percent" ? ` (${Number(q.discountValue)}%)` : ""}`} v={`− ${moneyExact(q.discount)}`} tone="good" />}
            <Sum k={q.taxAmount ? "Subtotal" : "Total"} v={moneyExact(q.price)} strong={!q.taxAmount} />
            {q.taxAmount > 0 && <Sum k={q.taxLabel ?? "Tax"} v={moneyExact(q.taxAmount)} />}
            {q.taxAmount > 0 && <Sum k="Total incl. tax" v={moneyExact(q.total)} big />}
          </section>
          {payment}
          {terms && <p className="whitespace-pre-line border-t border-line pt-3 text-xs text-muted">{terms}</p>}
        </>
      )}
    </article>
  );
}

const hrs = (h: number) => `${Math.round(h * 10) / 10} h`;
const kindName = (k: string) => LABOUR_KINDS.find(([x]) => x === k)?.[1] ?? "Work on site";

/**
 * Every paid hour the quote is based on: direct (on site) and indirect (prep, pickups, driving), with
 * the cost of each. Paid time the quote leaves out (no prep, pickup or travel) is listed as "not in
 * the price" with an estimate, so it's added before the quote goes out.
 */
function HoursTable({ q, b, t }: { q: Quote; b: Business; t: ReturnType<typeof quoteTotals> }) {
  const s = quoteSettings(b);
  const lines = q.items.labour.filter((l) => Number(l.hours) > 0);
  const wh = (l: (typeof lines)[number]) => (Number(l.workers) || 1) * Number(l.hours);
  const direct = lines.filter((l) => ON_SITE.includes(kindOf(l)));
  const indirect = lines.filter((l) => !ON_SITE.includes(kindOf(l)));
  const tr = q.items.travel;
  const crew = Math.max(1, ...direct.map((l) => Number(l.workers) || 1));
  const days = quoteDays(q) ?? suggestDays(q.items) ?? 1;
  const rate = s.hourlyCost;
  // What the plan will book anyway when the quote has none: 30 min prep a person a day, the usual drive, an hour's pickup.
  const missing: [string, string, number][] = [];
  if (direct.length && !indirect.some((l) => kindOf(l) === "prep")) missing.push(["Prep / load up", `30 min × ${crew} worker${crew === 1 ? "" : "s"} × ${days} day${days === 1 ? "" : "s"}`, 0.5 * crew * days]);
  if (direct.length && !indirect.some((l) => kindOf(l) === "pickup") && q.items.materials.some((m) => m.name)) missing.push(["Material pickup", "1 h, 1 worker", 1]);
  if (direct.length && !tr) missing.push(["Travel (driving)", `${days} round trip${days === 1 ? "" : "s"} × ${crew} × 2 × ${s.travelMinutes} min`, (days * crew * 2 * s.travelMinutes) / 60]);
  const missingH = missing.reduce((n, m) => n + m[2], 0);
  const dirH = direct.reduce((n, l) => n + wh(l), 0);
  const dirC = direct.reduce((n, l) => n + wh(l) * Number(l.rate), 0);
  const indH = indirect.reduce((n, l) => n + wh(l), 0) + t.travelHours;
  const indC = indirect.reduce((n, l) => n + wh(l) * Number(l.rate), 0) + t.travelTime / 100;
  const allH = dirH + indH;
  const cell = "py-1 text-right";
  const row = (l: (typeof lines)[number], i: number) => (
    <tr key={i} className="border-b border-line/60">
      <td className="py-1 pl-3">{l.description || "Labour"} <span className="text-xs text-muted">({kindName(kindOf(l))})</span></td>
      <td className={cell}>{l.workers || 1} × {l.hours} h</td>
      <td className={cell}>{hrs(wh(l))}</td>
      <td className={cell}>{d(Number(l.rate))}/h</td>
      <td className={cell}>{d(wh(l) * Number(l.rate))}</td>
    </tr>
  );
  const sub = (k: string, h: number, c: number, attr: string) => (
    <tr className="border-b border-line" {...{ [attr]: "" }}><td className="py-1 pl-3 font-semibold">{k}</td><td /><td className={`${cell} font-semibold`}>{hrs(h)}</td><td /><td className={`${cell} font-semibold`}>{d(c)}</td></tr>
  );
  return (
    <section data-hours>
      <h2 className="mb-1 font-semibold">Hours · {hrs(allH)} paid worker-hours: {hrs(dirH)} direct (on site) + {hrs(indH)} indirect (prep, pickups, travel)</h2>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] text-left">
          <thead><tr className="border-b border-line text-xs text-muted"><th className="py-1 font-medium">Work</th><th className="py-1 text-right font-medium">Workers × hours</th><th className="py-1 text-right font-medium">Worker-hours</th><th className="py-1 text-right font-medium">Rate</th><th className="py-1 text-right font-medium">Cost</th></tr></thead>
          <tbody>
            <tr><td colSpan={5} className="pt-2 text-xs font-semibold uppercase tracking-wide text-muted">Direct (on site)</td></tr>
            {direct.length ? direct.map(row) : <tr><td colSpan={5} className="py-1 pl-3 text-bad">No on-site hours</td></tr>}
            {sub("Direct hours", dirH, dirC, "data-hours-direct")}
            <tr><td colSpan={5} className="pt-2 text-xs font-semibold uppercase tracking-wide text-muted">Indirect (paid, not on site)</td></tr>
            {indirect.map(row)}
            {tr && t.travelHours > 0 && (
              <tr className="border-b border-line/60">
                <td className="py-1 pl-3">Driving <span className="text-xs text-muted">({tr.trips} round trip{tr.trips === 1 ? "" : "s"}, {tr.minutes} min each way)</span></td>
                <td className={cell}>{tr.workers} × {hrs(t.travelHours / Math.max(1, tr.workers))}</td>
                <td className={cell}>{hrs(t.travelHours)}</td>
                <td className={cell}>{d(Number(tr.rate))}/h</td>
                <td className={cell}>{moneyExact(t.travelTime)}</td>
              </tr>
            )}
            {!indirect.length && !(tr && t.travelHours > 0) && <tr><td colSpan={5} className="py-1 pl-3 text-muted">None priced</td></tr>}
            {sub("Indirect hours", indH, indC, "data-hours-indirect")}
            <tr className="font-semibold" data-hours-total><td className="py-1.5">Total paid hours</td><td /><td className={cell}>{hrs(allH)}</td><td /><td className={cell}>{d(dirC + indC)}</td></tr>
          </tbody>
        </table>
      </div>
      {allH > 0 && dirH > 0 && (
        <p className="mt-1 text-xs text-muted" data-hours-ratio>
          {Math.round((indH / allH) * 100)}% of the paid hours are indirect. Labour cost per on-site hour, indirect included: {d((dirC + indC) / dirH)}/h.
        </p>
      )}
      {missing.length > 0 && (
        <div className="mt-2 rounded-md border border-warn/50 bg-warn/5 p-2 text-xs" data-hours-missing>
          <p className="font-semibold">Paid time not in the price</p>
          <ul className="mt-1 space-y-0.5">
            {missing.map(([k, how, h]) => <li key={k}>{k}: about {hrs(h)} ({how})</li>)}
          </ul>
          <p className="mt-1">The crew plan books this time anyway. At {d(rate)}/h that&apos;s about {d(missingH * rate)} of cost the quote doesn&apos;t cover: add it in the builder.</p>
        </div>
      )}
    </section>
  );
}

function Table({ title, head, rows, total }: { title: string; head: string[]; rows: string[][]; total: string }) {
  return (
    <section>
      <h2 className="mb-1 font-semibold">{title}</h2>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] text-left">
          <thead><tr className="border-b border-line text-xs text-muted">{head.map((h, i) => <th key={h} className={`py-1 font-medium ${i ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={head.length} className="py-1 text-muted">None</td></tr>}
            {rows.map((r, i) => <tr key={i} className="border-b border-line/60">{r.map((cell, j) => <td key={j} className={`py-1 ${j ? "text-right" : ""}`}>{cell}</td>)}</tr>)}
            <tr><td colSpan={head.length - 1} className="py-1 text-right font-semibold">Subtotal</td><td className="py-1 text-right font-semibold">{total}</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Sum({ k, v, strong, big, tone }: { k: string; v: string; strong?: boolean; big?: boolean; tone?: "good" | "bad" }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? "font-semibold" : ""} ${big ? "pt-1 text-base font-bold" : ""}`}>
      <span className={strong || big ? "" : "text-muted"}>{k}</span>
      <span className={tone === "bad" ? "text-bad" : tone === "good" ? "text-good" : ""}>{v}</span>
    </div>
  );
}
