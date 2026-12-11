import type { LabourKind, QuoteItems, QuoteTravel } from "@/db/schema";

/*
 * Quote pricing (no database code: the builder uses this live in the browser, and the server
 * recomputes it on save). Inputs are in dollars; results in cents.
 *   cost   = labour (workers × hours × cost per worker-hour) + materials (units × unit cost) + other
 *            + travel (round trips × workers × minutes there and back × cost per worker-hour,
 *                      plus round trips × km there and back × cost per km)
 *   profit = a margin % of the price (price = cost ÷ (1 − margin)), or a set dollar amount
 *   list price = cost + profit; discount (% or $) comes off that; price = list price − discount
 *   tax (if on) is on the price; total = price + tax
 */

const n = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
const cents = (dollars: number) => Math.round(dollars * 100);

export type Pricing = {
  marginType: "percent" | "amount";
  marginValue: number | string;
  discountType?: "percent" | "amount";
  discountValue?: number | string;
  includeTax?: boolean;
  taxRate: number | string | null;
};

/** Kinds of labour, for the hour breakdown. On-site kinds are what the crew plan counts as work hours. */
export const LABOUR_KINDS: [LabourKind, string][] = [
  ["work", "Work on site"],
  ["setup", "Set-up & protection"],
  ["prep", "Prep / load up"],
  ["pickup", "Material pickup"],
  ["cleanup", "Clean-up"],
  ["other", "Other"],
];
export const ON_SITE: LabourKind[] = ["work", "setup", "cleanup", "other"];
export const kindOf = (l: { kind?: LabourKind }) => l.kind ?? "work";

/** Travel time and vehicle cost (dollars) and hours for a quote's travel. */
export function travelTotals(t: QuoteTravel | null | undefined) {
  if (!t) return { hours: 0, time: 0, vehicle: 0, km: 0 };
  const hours = n(t.trips) * Math.max(1, n(t.workers)) * ((n(t.minutes) * 2) / 60);
  const km = n(t.trips) * n(t.km) * 2;
  return { hours, time: hours * n(t.rate), vehicle: km * n(t.perKm), km };
}

export function quoteTotals(items: QuoteItems, p: Pricing) {
  const labour = items.labour.reduce((s, l) => s + n(l.workers || 1) * n(l.hours) * n(l.rate), 0);
  const hours = items.labour.reduce((s, l) => s + n(l.workers || 1) * n(l.hours), 0);
  const byKind = Object.fromEntries(LABOUR_KINDS.map(([k]) => [k, 0])) as Record<LabourKind, number>;
  for (const l of items.labour) byKind[kindOf(l)] += n(l.workers || 1) * n(l.hours);
  const tr = travelTotals(items.travel);
  const travel = tr.time + tr.vehicle;
  const materials = items.materials.reduce((s, m) => s + n(m.qty) * n(m.unitCost), 0);
  const other = items.other.reduce((s, o) => s + n(o.amount), 0);
  const cost = labour + materials + other + travel;
  const list = p.marginType === "amount" ? cost + n(p.marginValue) : cost / (1 - Math.min(95, n(p.marginValue)) / 100);
  const listC = cents(list);
  const costC = cents(cost);
  const discountC = Math.min(listC, p.discountType === "amount" ? cents(n(p.discountValue)) : Math.round((listC * Math.min(100, n(p.discountValue))) / 100));
  const priceC = listC - discountC;
  const profitC = priceC - costC;
  const rate = p.includeTax === false ? 0 : n(p.taxRate);
  const taxC = Math.round((priceC * rate) / 100);
  return {
    labour: cents(labour),
    travel: cents(travel),
    travelTime: cents(tr.time),
    vehicle: cents(tr.vehicle),
    travelHours: tr.hours,
    travelKm: tr.km,
    byKind, // worker-hours per kind of labour (travel not included)
    onSiteHours: ON_SITE.reduce((s, k) => s + byKind[k], 0),
    materials: cents(materials),
    other: cents(other),
    hours,
    cost: costC,
    listPrice: listC,
    discount: discountC,
    price: priceC, // after discount, before tax
    profit: profitC,
    taxRate: rate,
    tax: taxC,
    total: priceC + taxC,
    marginPct: priceC ? (profitC / priceC) * 100 : 0, // profit as a share of the price
    markupPct: costC ? (profitC / costC) * 100 : 0, // profit as a share of the cost
  };
}

/** Keep only sensible rows (and numbers) from what the builder sent. */
export function cleanItems(raw: unknown): QuoteItems {
  const r = (raw ?? {}) as Partial<QuoteItems>;
  const num = (v: unknown, max = 1e7) => Math.min(max, n(v));
  const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  return {
    labour: (Array.isArray(r.labour) ? r.labour : []).slice(0, 30).map((l) => ({ description: str(l.description), workers: Math.max(1, Math.round(num(l.workers, 100)) || 1), hours: num(l.hours, 10000), rate: num(l.rate, 1000), kind: LABOUR_KINDS.some(([k]) => k === l.kind) ? l.kind : "work" })).filter((l) => l.description || l.hours),
    materials: (Array.isArray(r.materials) ? r.materials : []).slice(0, 60).map((m) => ({ name: str(m.name), unit: str(m.unit, 30), qty: num(m.qty, 1e6), unitCost: num(m.unitCost, 1e6) })).filter((m) => m.name || m.qty),
    other: (Array.isArray(r.other) ? r.other : []).slice(0, 20).map((o) => ({ description: str(o.description), amount: num(o.amount) })).filter((o) => o.description || o.amount),
    travel: r.travel && typeof r.travel === "object" && n(r.travel.trips) > 0
      ? { trips: Math.round(num(r.travel.trips, 365)), workers: Math.max(1, Math.round(num(r.travel.workers, 100)) || 1), minutes: num(r.travel.minutes, 600), km: num(r.travel.km, 2000), perKm: num(r.travel.perKm, 20), rate: num(r.travel.rate, 1000) }
      : null,
  };
}
