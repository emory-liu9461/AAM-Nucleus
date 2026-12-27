import type { Business, Quote, QuoteItems, QuoteOption, QuoteSettings } from "@/db/schema";
import { quoteTotals } from "./quote-math";

/*
 * Good / Better / Best and "pay over time" for customer quotes (no database code).
 * The quote as built is the first choice. Each upgrade adds a line at its extra cost and is priced with the
 * quote's own margin, discount and tax, so the profit on an upgrade matches the rest of the quote.
 */

export const DEFAULT_BASE_NAME = "Standard";

/** The quote's items with an upgrade's extra cost added as a line. */
export function withOption(items: QuoteItems, o: QuoteOption): QuoteItems {
  return { ...items, other: [...items.other, { description: `Upgrade: ${o.name}${o.summary ? `: ${o.summary}` : ""}`.slice(0, 200), amount: o.cost }] };
}

const pricing = (q: Pick<Quote, "marginType" | "marginValue" | "discountType" | "discountValue" | "includeTax">, b: Pick<Business, "taxRate">) => ({
  marginType: q.marginType, marginValue: q.marginValue, discountType: q.discountType, discountValue: q.discountValue, includeTax: q.includeTax, taxRate: b.taxRate,
});

/** Totals for an upgrade: the saved quote's numbers plus what the upgrade adds (so the first choice is always what was approved). */
export function optionTotals(q: Pick<Quote, "items" | "marginType" | "marginValue" | "discountType" | "discountValue" | "includeTax" | "cost" | "listPrice" | "discount" | "price" | "taxAmount" | "total">, b: Pick<Business, "taxRate">, o: QuoteOption) {
  const p = pricing(q, b);
  const before = quoteTotals(q.items, p);
  const after = quoteTotals(withOption(q.items, o), p);
  const d = (k: "cost" | "listPrice" | "discount" | "price" | "tax" | "total") => after[k] - before[k];
  return { cost: q.cost + d("cost"), listPrice: q.listPrice + d("listPrice"), discount: q.discount + d("discount"), price: q.price + d("price"), taxAmount: q.taxAmount + d("tax"), total: q.total + d("total") };
}

/** The choices shown to the customer: the quote as built, then each upgrade. */
export function quoteChoices(q: Quote, b: Pick<Business, "taxRate">) {
  const opts = (q.options ?? []).filter((o) => o.name);
  if (!opts.length) return [];
  return [
    { index: -1, name: q.baseOptionName || DEFAULT_BASE_NAME, summary: "Everything in the quote above.", total: q.total, price: q.price },
    ...opts.map((o, i) => { const t = optionTotals(q, b, o); return { index: i, name: o.name, summary: o.summary, total: t.total, price: t.price }; }),
  ];
}

export function cleanOptions(form: FormData): { base?: string; options: QuoteOption[] } {
  const str = (k: string, n: number) => String(form.get(k) ?? "").trim().slice(0, n);
  const options: QuoteOption[] = [];
  for (const i of [0, 1]) {
    const name = str(`name${i}`, 60);
    const cost = Math.min(1e7, Math.max(0, Number(String(form.get(`cost${i}`) ?? "").replace(/[$,]/g, "")) || 0));
    if (name && cost > 0) options.push({ name, summary: str(`summary${i}`, 300), cost });
  }
  return { base: str("base", 60) || undefined, options };
}

/* ---------- pay over time ---------- */

export function financingSettings(b: Pick<Business, "quoteSettings">) {
  const f: NonNullable<QuoteSettings["financing"]> = b.quoteSettings?.financing ?? {};
  return { on: Boolean(f.on), apr: f.apr ?? 9.99, months: f.months ?? 60, minTotal: f.minTotal ?? 1000, note: f.note ?? "On approved credit. Your rate and payment depend on the lender's approval." };
}

/** Monthly payment (cents) for a loan of `total` cents over `months` at `apr` % a year. */
export function monthlyPayment(total: number, apr: number, months: number) {
  if (months <= 0) return total;
  const r = apr / 100 / 12;
  return Math.ceil(r > 0 ? (total * r) / (1 - Math.pow(1 + r, -months)) : total / months);
}

/** "about $X/month" for a total, or null when financing is off or the job is too small. */
export function monthlyFor(b: Pick<Business, "quoteSettings">, total: number) {
  const f = financingSettings(b);
  if (!f.on || total < f.minTotal * 100) return null;
  return { amount: monthlyPayment(total, f.apr, f.months), months: f.months, apr: f.apr, note: f.note };
}
