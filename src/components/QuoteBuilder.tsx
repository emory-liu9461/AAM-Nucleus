"use client";

import { useActionState, useMemo, useState } from "react";
import type { FormState } from "@/app/auth-actions";
import type { LabourKind, QuoteItems, QuotePaymentPlan, QuoteTravel } from "@/db/schema";
import { LABOUR_KINDS, ON_SITE, PAYMENT_PRESETS, PAY_WHEN, kindOf, guessDriveMinutes, paymentSchedule, quoteTotals, suggestDays, travelTotals } from "@/lib/quote-math";

/* Build a quote from labour and materials; totals update as you type. The server recomputes on save. */

type Props = {
  action: (s: FormState, f: FormData) => Promise<FormState>;
  editable: boolean;
  initial: {
    title: string;
    scope: string;
    items: QuoteItems;
    marginType: "percent" | "amount";
    marginValue: string;
    discountType: "percent" | "amount";
    discountValue: string;
    includeTax: boolean;
    validUntil: string;
    estimatedDays: string; // "" = use the suggestion from the labour
    paymentPlan: QuotePaymentPlan;
  };
  payWays?: string; // how customers can pay, e.g. "card, e-Transfer or cheque"
  hourlyCost: number;
  travelDefaults: { perKm: number; minutes: number; fuelUse?: number; fuelPrice?: number; hasStart?: boolean; settingsHref?: string };
  jobAddress?: string; // the customer's address, to measure the drive to
  estimateTravel?: (address: string) => Promise<{ km: number; minutes: number; source: string; to: string } | { error: string }>;
  priceList: { name: string; unit: string; unitCost: number }[];
  taxRate: number;
  taxLabel: string;
  scopeSuggested?: boolean; // the scope box holds a suggestion, not saved yet
};

const fmt = (c: number) => new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(c / 100);
const lineFmt = (d: number) => new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(d);

export function QuoteBuilder({ action, editable, initial, hourlyCost, travelDefaults, priceList, taxRate, taxLabel, payWays, scopeSuggested, jobAddress, estimateTravel }: Props) {
  const [state, formAction, pending] = useActionState(action, null);
  const [title, setTitle] = useState(initial.title);
  const [scope, setScope] = useState(initial.scope);
  const [labour, setLabour] = useState(initial.items.labour);
  const [materials, setMaterials] = useState(initial.items.materials);
  const [other, setOther] = useState(initial.items.other);
  const [travel, setTravel] = useState<QuoteTravel | null>(initial.items.travel ?? null);
  const [marginType, setMarginType] = useState(initial.marginType);
  const [marginValue, setMarginValue] = useState(initial.marginValue);
  const [discountType, setDiscountType] = useState(initial.discountType);
  const [discountValue, setDiscountValue] = useState(initial.discountValue);
  const [includeTax, setIncludeTax] = useState(initial.includeTax);
  const [validUntil, setValidUntil] = useState(initial.validUntil);
  const [plan, setPlan] = useState<QuotePaymentPlan>(initial.paymentPlan);
  const [days, setDays] = useState(initial.estimatedDays);
  const [address, setAddress] = useState(initial.items.travel?.to || jobAddress || "");
  const [measuring, setMeasuring] = useState(false);
  const [measureMsg, setMeasureMsg] = useState<{ ok?: string; error?: string } | null>(null);

  const items = { labour, materials, other, travel };
  const t = useMemo(
    () => quoteTotals({ labour, materials, other, travel }, { marginType, marginValue, discountType, discountValue, includeTax, taxRate }),
    [labour, materials, other, travel, marginType, marginValue, discountType, discountValue, includeTax, taxRate],
  );
  const tr = travelTotals(travel);
  const setT = (patch: Partial<QuoteTravel>) => setTravel(travel ? { ...travel, ...patch } : travel);
  // A first guess at the trips: one a day for the on-site work, with the biggest crew.
  const addTravel = () => {
    const crew = Math.max(1, ...labour.map((l) => l.workers || 1));
    const base: QuoteTravel = { trips: Math.max(1, Math.ceil(t.onSiteHours / (crew * 8))), workers: crew, minutes: travelDefaults.minutes, km: 15, perKm: travelDefaults.perKm, rate: hourlyCost, fuelUse: travelDefaults.fuelUse ?? 0, fuelPrice: travelDefaults.fuelPrice ?? 0 };
    setTravel(base);
    if (address.trim() && travelDefaults.hasStart) measure(base);
  };
  // Distance and driving time from the starting location to the job address (each way).
  const measure = async (onto?: QuoteTravel) => {
    if (!estimateTravel) return;
    setMeasuring(true);
    setMeasureMsg(null);
    try {
      const r = await estimateTravel(address);
      if ("error" in r) setMeasureMsg({ error: r.error });
      else {
        const patch = { km: r.km, minutes: r.minutes, to: r.to, source: r.source };
        setTravel((cur) => ({ ...(cur ?? onto!), ...patch }));
        setMeasureMsg({ ok: `${r.km} km and about ${r.minutes} min each way${r.source === "straight line" ? " (estimated from the straight-line distance; the route service didn't answer)" : " (OpenStreetMap)"}.` });
      }
    } catch {
      setMeasureMsg({ error: "Couldn't work out the distance. Type the km and minutes instead." });
    }
    setMeasuring(false);
  };
  const suggested = suggestDays({ labour });
  const pays = paymentSchedule(t.total, plan);
  const setStage = (i: number, patch: Partial<QuotePaymentPlan["stages"][number]>) => setPlan({ ...plan, stages: plan.stages.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const beforeBalance = plan.stages.slice(0, -1).reduce((sum, x) => sum + (Number(x.percent) || 0), 0);
  const hrs = (h: number) => `${Math.round(h * 10) / 10} h`;
  const set = <T,>(list: T[], setList: (v: T[]) => void, i: number, patch: Partial<T>) => setList(list.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const ro = !editable;

  return (
    <form action={formAction} className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <input type="hidden" name="items" value={JSON.stringify(items)} />
      <input type="hidden" name="paymentPlan" value={JSON.stringify(plan)} />
      <div className="min-w-0 space-y-5">
        <section className="card space-y-3">
          <label className="field">Quote title (the customer sees this)<input className="input" name="title" value={title} onChange={(e) => setTitle(e.target.value)} disabled={ro} /></label>
          <label className="field">What&apos;s included (scope of work, shown to the customer)
            <textarea className="input" name="scope" rows={4} value={scope} onChange={(e) => setScope(e.target.value)} disabled={ro} placeholder={"e.g. Paint walls and ceilings in 3 bedrooms and the hallway (2 coats).\nPatch and sand nail holes. Move and cover furniture. Full clean-up."} />
          </label>
          {scopeSuggested && scope === initial.scope && <p className="text-xs font-semibold text-accent" data-scope-suggested>✨ Suggested scope (from the labour lines and your trade&apos;s checklist): check it, make it specific to this job, and save. A quote can&apos;t be approved or sent without a scope.</p>}
          {!scope.trim() && <p className="text-xs font-semibold text-bad">Required: the quote can&apos;t be approved or sent without a scope of work.</p>}
        </section>

        <section className="card space-y-3">
          <div className="card-title mb-0">Labour</div>
          <div className="hidden grid-cols-[1fr_150px_80px_90px_120px_100px_28px] gap-2 text-xs text-muted sm:grid"><span>Work</span><span>Type</span><span>Workers</span><span>Hours each</span><span>Cost / worker-hour</span><span className="text-right">Line cost</span><span /></div>
          {labour.map((l, i) => (
            <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_150px_80px_90px_120px_100px_28px] sm:items-center" data-labour>
              <input className="input col-span-2 sm:col-span-1" aria-label="Work" placeholder="e.g. Prep and painting" value={l.description} onChange={(e) => set(labour, setLabour, i, { description: e.target.value })} disabled={ro} />
              <select className="input col-span-2 sm:col-span-1" aria-label="Type of work" value={kindOf(l)} onChange={(e) => set(labour, setLabour, i, { kind: e.target.value as LabourKind })} disabled={ro}>
                {LABOUR_KINDS.map(([k, name]) => <option key={k} value={k}>{name}</option>)}
              </select>
              <input className="input" aria-label="Workers" type="number" min={1} step={1} value={l.workers} onChange={(e) => set(labour, setLabour, i, { workers: Number(e.target.value) })} disabled={ro} />
              <input className="input" aria-label="Hours each" type="number" min={0} step={0.5} value={l.hours} onChange={(e) => set(labour, setLabour, i, { hours: Number(e.target.value) })} disabled={ro} />
              <input className="input" aria-label="Cost per worker-hour" type="number" min={0} step={0.5} value={l.rate} onChange={(e) => set(labour, setLabour, i, { rate: Number(e.target.value) })} disabled={ro} />
              <span className="text-right text-sm">{lineFmt((l.workers || 1) * (l.hours || 0) * (l.rate || 0))}</span>
              {editable ? <button type="button" className="text-muted hover:text-bad" aria-label="Remove line" onClick={() => setLabour(labour.filter((_, j) => j !== i))}>×</button> : <span />}
            </div>
          ))}
          {editable && <button type="button" className="btn-ghost text-sm" onClick={() => setLabour([...labour, { description: "", workers: 1, hours: 8, rate: hourlyCost, kind: "work" }])}>+ Add labour</button>}
          <p className="text-xs text-muted">The type sorts the hours (work on site, set-up, prep, pickups, clean-up). The crew plan counts on-site hours: work, set-up, clean-up and other.</p>
        </section>

        <section className="card space-y-3" id="travel">
          <div className="flex items-center justify-between gap-2">
            <div className="card-title mb-0">Travel</div>
            {travel && editable && <button type="button" className="text-xs text-bad hover:underline" onClick={() => setTravel(null)}>Remove travel</button>}
          </div>
          {!travel ? (
            <>
              <p className="text-xs text-muted">The crew&apos;s time driving to the job and back, and the vehicle cost, for every trip.</p>
              {editable && <button type="button" className="btn-ghost text-sm" onClick={addTravel}>+ Add travel</button>}
            </>
          ) : (
            <>
              <div className="space-y-1">
                <div className="flex flex-wrap items-end gap-2">
                  <label className="field min-w-[14rem] flex-1">Job address
                    <input className="input" aria-label="Job address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street, town" maxLength={300} disabled={ro} data-job-address />
                  </label>
                  {editable && estimateTravel && (
                    <button type="button" className="btn-ghost text-sm" onClick={() => measure()} disabled={measuring || !address.trim() || !travelDefaults.hasStart} data-measure>
                      {measuring ? "Measuring…" : "📍 Calculate distance"}
                    </button>
                  )}
                </div>
                {editable && !travelDefaults.hasStart && (
                  <p className="text-xs text-warn" data-no-start>Set your starting location in <a className="underline" href={travelDefaults.settingsHref ?? "#"}>Settings → Quotes</a> to work out the km and driving time from the address.</p>
                )}
                {measureMsg?.ok && <p className="text-xs text-good" data-measure-ok>📍 {measureMsg.ok}</p>}
                {measureMsg?.error && <p className="text-xs text-bad" data-measure-error>{measureMsg.error}</p>}
                {!measureMsg && travel.to && travel.source && <p className="text-xs text-muted">Measured to {travel.to} ({travel.source === "osm" ? "OpenStreetMap" : "straight-line estimate"}).</p>}
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <label className="field">Round trips<input className="input" aria-label="Round trips" type="number" min={1} step={1} value={travel.trips} onChange={(e) => setT({ trips: Number(e.target.value) })} disabled={ro} /></label>
                <label className="field">Workers each trip<input className="input" aria-label="Workers each trip" type="number" min={1} step={1} value={travel.workers} onChange={(e) => setT({ workers: Number(e.target.value) })} disabled={ro} /></label>
                <label className="field">Minutes each way<input className="input" aria-label="Minutes each way" type="number" min={0} step={5} value={travel.minutes} onChange={(e) => setT({ minutes: Number(e.target.value) })} disabled={ro} /></label>
                <label className="field">km each way<input className="input" aria-label="km each way" type="number" min={0} step={0.1} value={travel.km} onChange={(e) => {
                  // Typing the km suggests the drive time, unless the minutes were typed by hand.
                  const km = Number(e.target.value);
                  const auto = !travel.minutes || travel.minutes === guessDriveMinutes(travel.km) || travel.minutes === travelDefaults.minutes || Boolean(travel.source);
                  setT({ km, source: undefined, ...(auto && km > 0 ? { minutes: guessDriveMinutes(km) } : {}) });
                }} disabled={ro} /></label>
                <label className="field">Vehicle $ per km (not fuel)<input className="input" aria-label="Vehicle cost per km" type="number" min={0} step={0.01} value={travel.perKm} onChange={(e) => setT({ perKm: Number(e.target.value) })} disabled={ro} /></label>
                <label className="field">Cost / worker-hour<input className="input" aria-label="Travel cost per worker-hour" type="number" min={0} step={0.5} value={travel.rate} onChange={(e) => setT({ rate: Number(e.target.value) })} disabled={ro} /></label>
                <label className="field">Fuel use (L / 100 km)<input className="input" aria-label="Fuel use" type="number" min={0} step={0.1} value={travel.fuelUse ?? 0} onChange={(e) => setT({ fuelUse: Number(e.target.value) })} disabled={ro} /></label>
                <label className="field">Fuel $ per litre<input className="input" aria-label="Fuel price" type="number" min={0} step={0.01} value={travel.fuelPrice ?? 0} onChange={(e) => setT({ fuelPrice: Number(e.target.value) })} disabled={ro} /></label>
              </div>
              {travel.km > 0 && !travel.source && travel.minutes !== guessDriveMinutes(travel.km) && (
                <p className="text-xs text-muted" data-drive-guess>
                  {travel.km} km is about {guessDriveMinutes(travel.km)} min of driving each way (at 50 km/h).{" "}
                  {editable && <button type="button" className="text-accent hover:underline" onClick={() => setT({ minutes: guessDriveMinutes(travel.km) })}>Use {guessDriveMinutes(travel.km)} min</button>}
                </p>
              )}
              <div className="rounded-md border border-line text-sm" data-travel-breakdown>
                <div className="flex justify-between gap-2 px-3 py-1.5"><span>Driving time (labour): {travel.trips} × 2 × {travel.minutes} min × {travel.workers} worker{travel.workers === 1 ? "" : "s"} = {hrs(tr.hours)}</span><span data-travel-labour>{lineFmt(tr.time)}</span></div>
                <div className="flex justify-between gap-2 border-t border-line px-3 py-1.5"><span>Vehicle: {Math.round(tr.km * 10) / 10} km × {lineFmt(travel.perKm)}</span><span data-travel-wear>{lineFmt(tr.wear)}</span></div>
                <div className="flex justify-between gap-2 border-t border-line px-3 py-1.5"><span>Fuel: {Math.round(tr.litres * 10) / 10} L × {lineFmt(travel.fuelPrice ?? 0)}</span><span data-travel-fuel>{lineFmt(tr.fuel)}</span></div>
              </div>
              <p className="text-sm" data-travel>
                {hrs(tr.hours)} of crew travel time ({lineFmt(tr.time)}) + {Math.round(tr.km)} km driven ({lineFmt(tr.wear)} vehicle + {lineFmt(tr.fuel)} fuel) = <b>{lineFmt(tr.time + tr.vehicle)}</b>
              </p>
            </>
          )}
        </section>

        <section className="card space-y-3">
          <div className="card-title mb-0">Materials</div>
          <div className="hidden grid-cols-[1fr_80px_90px_110px_100px_28px] gap-2 text-xs text-muted sm:grid"><span>Item</span><span>Units</span><span>Unit</span><span>Cost / unit</span><span className="text-right">Line cost</span><span /></div>
          <datalist id="price-list">{priceList.map((p) => <option key={p.name} value={p.name}>{`${lineFmt(p.unitCost)} / ${p.unit}`}</option>)}</datalist>
          {materials.map((m, i) => (
            <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[1fr_80px_90px_110px_100px_28px] sm:items-center">
              <input className="input col-span-2 sm:col-span-1" aria-label="Item" list="price-list" placeholder="Start typing, e.g. Paint" value={m.name} disabled={ro}
                onChange={(e) => {
                  const hit = priceList.find((p) => p.name.toLowerCase() === e.target.value.toLowerCase());
                  set(materials, setMaterials, i, hit ? { name: hit.name, unit: hit.unit, unitCost: hit.unitCost } : { name: e.target.value });
                }} />
              <input className="input" aria-label="Units needed" type="number" min={0} step={0.5} value={m.qty} onChange={(e) => set(materials, setMaterials, i, { qty: Number(e.target.value) })} disabled={ro} />
              <input className="input" aria-label="Unit" placeholder="gallon" value={m.unit} onChange={(e) => set(materials, setMaterials, i, { unit: e.target.value })} disabled={ro} />
              <input className="input" aria-label="Cost per unit" type="number" min={0} step={0.01} value={m.unitCost} onChange={(e) => set(materials, setMaterials, i, { unitCost: Number(e.target.value) })} disabled={ro} />
              <span className="text-right text-sm">{lineFmt((m.qty || 0) * (m.unitCost || 0))}</span>
              {editable ? <button type="button" className="text-muted hover:text-bad" aria-label="Remove line" onClick={() => setMaterials(materials.filter((_, j) => j !== i))}>×</button> : <span />}
            </div>
          ))}
          {editable && <button type="button" className="btn-ghost text-sm" onClick={() => setMaterials([...materials, { name: "", unit: "", qty: 1, unitCost: 0 }])}>+ Add material</button>}
          <p className="text-xs text-muted">Pick from your price list (Settings → Quotes) to fill in the unit and cost, or type your own.</p>
        </section>

        <section className="card space-y-3" id="payments">
          <div>
            <div className="card-title mb-0">Payment schedule</div>
            <p className="text-xs text-muted">How the customer pays: shown on their quote with the amount of each payment. The last payment is the balance (whatever is left).{payWays ? ` Ways to pay (from Settings → Payments): ${payWays}.` : ""}</p>
          </div>
          {editable && (
            <div className="flex flex-wrap gap-1.5">
              {PAYMENT_PRESETS.map(([name, p]) => (
                <button key={name} type="button" className="rounded-full border border-line px-2.5 py-1 text-xs hover:border-accent" onClick={() => setPlan({ ...p, note: plan.note })}>{name}</button>
              ))}
            </div>
          )}
          <datalist id="pay-when">{PAY_WHEN.map((w) => <option key={w} value={w} />)}</datalist>
          <div className="space-y-2">
            {pays.map((p, i) => (
              <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[150px_90px_minmax(0,1fr)_100px_28px] sm:items-center" data-pay>
                <input className="input col-span-2 sm:col-span-1" aria-label="Payment" value={plan.stages[i].label} onChange={(e) => setStage(i, { label: e.target.value })} disabled={ro} />
                {p.last ? (
                  <span className="text-sm text-muted" title="The balance is whatever is left">{Math.round(p.percent * 100) / 100}% (rest)</span>
                ) : (
                  <span className="flex items-center gap-1"><input className="input" aria-label="Percent of the total" type="number" min={1} max={99} step={1} value={plan.stages[i].percent} onChange={(e) => setStage(i, { percent: Number(e.target.value) })} disabled={ro} />%</span>
                )}
                <input className="input col-span-2 sm:col-span-1" aria-label="When it's due" list="pay-when" value={plan.stages[i].when} onChange={(e) => setStage(i, { when: e.target.value })} disabled={ro} placeholder="When it's due" />
                <span className="text-right text-sm font-medium">{fmt(p.amount)}</span>
                {editable && plan.stages.length > 1 ? <button type="button" className="text-muted hover:text-bad" aria-label="Remove payment" onClick={() => setPlan({ ...plan, stages: plan.stages.filter((_, j) => j !== i) })}>×</button> : <span />}
              </div>
            ))}
          </div>
          {beforeBalance >= 100 && <p className="text-xs text-bad" role="alert">The payments before the balance add up to {beforeBalance}%. Leave something for the balance.</p>}
          {editable && plan.stages.length < 6 && (
            <button type="button" className="btn-ghost text-sm" onClick={() => setPlan({ ...plan, stages: [...plan.stages.slice(0, -1), { label: "Progress payment", percent: 20, when: PAY_WHEN[3] }, plan.stages[plan.stages.length - 1]] })}>+ Add a payment</button>
          )}
          <label className="field">Payment note (optional, shown to the customer)
            <input className="input" maxLength={500} value={plan.note ?? ""} onChange={(e) => setPlan({ ...plan, note: e.target.value })} disabled={ro} placeholder="e.g. The deposit holds your start date. Card payments: a link comes with each invoice." />
          </label>
        </section>

        <section className="card space-y-3">
          <div className="card-title mb-0">Other costs</div>
          {other.map((o, i) => (
            <div key={i} className="grid grid-cols-[1fr_120px_28px] items-center gap-2">
              <input className="input" aria-label="Description" placeholder="e.g. Equipment rental, permit, disposal" value={o.description} onChange={(e) => set(other, setOther, i, { description: e.target.value })} disabled={ro} />
              <input className="input" aria-label="Amount" type="number" min={0} step={0.01} value={o.amount} onChange={(e) => set(other, setOther, i, { amount: Number(e.target.value) })} disabled={ro} />
              {editable ? <button type="button" className="text-muted hover:text-bad" aria-label="Remove line" onClick={() => setOther(other.filter((_, j) => j !== i))}>×</button> : <span />}
            </div>
          ))}
          {editable && <button type="button" className="btn-ghost text-sm" onClick={() => setOther([...other, { description: "", amount: 0 }])}>+ Add other cost</button>}
        </section>
      </div>

      <aside className="space-y-4 lg:sticky lg:top-4 lg:self-start">
        <section className="card space-y-3">
          <div className="card-title mb-0">Pricing</div>
          <div className="field">Profit
            <div className="flex gap-2">
              <select className="input w-28" name="marginType" value={marginType} onChange={(e) => setMarginType(e.target.value as "percent" | "amount")} disabled={ro}>
                <option value="percent">% margin</option><option value="amount">$ amount</option>
              </select>
              <input className="input" name="marginValue" type="number" min={0} step={marginType === "percent" ? 1 : 0.01} value={marginValue} onChange={(e) => setMarginValue(e.target.value)} disabled={ro} />
            </div>
            <span className="font-normal">{marginType === "percent" ? "Share of the price that's profit." : "Dollars added on top of the cost."}</span>
          </div>
          <div className="field">Discount
            <div className="flex gap-2">
              <select className="input w-28" name="discountType" value={discountType} onChange={(e) => setDiscountType(e.target.value as "percent" | "amount")} disabled={ro}>
                <option value="percent">% off</option><option value="amount">$ off</option>
              </select>
              <input className="input" name="discountValue" type="number" min={0} step={discountType === "percent" ? 1 : 0.01} value={discountValue} onChange={(e) => setDiscountValue(e.target.value)} disabled={ro} />
            </div>
          </div>
          <input type="hidden" name="includeTax" value={includeTax ? "on" : "off"} />
          <button type="button" disabled={ro || !taxRate} onClick={() => setIncludeTax(!includeTax)} aria-pressed={includeTax}
            className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-sm font-medium ${includeTax && taxRate ? "border-accent bg-accent/10 text-accent" : "border-line text-muted"}`}>
            <span>{taxRate ? `${taxLabel} ${taxRate}%` : "No tax set (Settings → Sales tax)"}</span>
            <span>{includeTax && taxRate ? "Tax: on" : "Tax: off"}</span>
          </button>
          <label className="field">Valid until<input className="input" type="date" name="validUntil" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} disabled={ro} /></label>
          <div className="field" data-quote-days-field>Time to complete (working days)
            <div className="flex items-center gap-2">
              <input className="input w-24" type="number" name="estimatedDays" min={1} max={365} step={1} value={days} placeholder={suggested ? String(suggested) : "—"} onChange={(e) => setDays(e.target.value)} disabled={ro} />
              {days && suggested && Number(days) !== suggested && !ro && <button type="button" className="text-xs text-accent" onClick={() => setDays("")}>Use the suggestion ({suggested})</button>}
            </div>
            <span className="font-normal" data-quote-days-suggested>
              {suggested
                ? `Suggested: ${suggested} day${suggested === 1 ? "" : "s"} (${Math.round(t.onSiteHours * 10) / 10} on-site worker-hours, crew of ${Math.max(1, ...labour.filter((l) => kindOf(l) !== "prep" && kindOf(l) !== "pickup").map((l) => l.workers || 1))}, 8-hour days). ${days ? "" : "Leave blank to use it."} Shown to the customer.`
                : "Add the labour and we'll suggest it. Shown to the customer."}
            </span>
          </div>
        </section>

        <section className="card space-y-1 text-sm">
          <div className="rounded-md bg-bg p-2 text-xs" data-hours>
            <div className="mb-1 font-semibold text-ink">Hours</div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">Direct (on site)</div>
            {LABOUR_KINDS.filter(([k]) => ON_SITE.includes(k) && t.byKind[k] > 0).map(([k, name]) => <Row key={k} k={name} v={hrs(t.byKind[k])} />)}
            <Row k="Direct hours" v={hrs(t.onSiteHours)} strong />
            <div className="mt-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Indirect (paid, not on site)</div>
            {LABOUR_KINDS.filter(([k]) => !ON_SITE.includes(k) && t.byKind[k] > 0).map(([k, name]) => <Row key={k} k={name} v={hrs(t.byKind[k])} />)}
            {t.travelHours > 0 && <Row k="Travel" v={hrs(t.travelHours)} />}
            <Row k="Indirect hours" v={hrs(t.indirectHours)} strong />
            {t.indirectHours === 0 && t.onSiteHours > 0 && <p className="mt-0.5 text-amber-600 dark:text-amber-400" data-no-indirect>No prep, pickup or travel time: the crew is paid for it too. Add a Prep line or travel.</p>}
            <div className="mt-1 border-t border-line pt-1"><Row k="Total paid worker-hours" v={hrs(t.hours + t.travelHours)} strong /></div>
          </div>
          <Row k={`Labour (${t.hours} worker-hours)`} v={fmt(t.labour)} />
          {t.travel > 0 && <Row k={`Travel (${hrs(t.travelHours)} + ${Math.round(t.travelKm)} km)`} v={fmt(t.travel)} />}
          <Row k="Materials" v={fmt(t.materials)} />
          {t.other > 0 && <Row k="Other costs" v={fmt(t.other)} />}
          <Row k="Your cost" v={fmt(t.cost)} strong />
          <Row k={`Profit (${t.marginPct.toFixed(0)}% margin · ${t.markupPct.toFixed(0)}% markup)`} v={fmt(t.profit)} tone={t.profit < 0 ? "bad" : "good"} />
          <div className="my-2 border-t border-line" />
          {t.discount > 0 && <Row k="Price before discount" v={fmt(t.listPrice)} />}
          {t.discount > 0 && <Row k="Discount" v={`− ${fmt(t.discount)}`} />}
          <Row k="Price" v={fmt(t.price)} strong />
          {t.tax > 0 && <Row k={`${taxLabel} ${t.taxRate}%`} v={fmt(t.tax)} />}
          <div className="flex items-baseline justify-between pt-1 text-lg font-bold"><span>{t.tax > 0 ? "Total incl. tax" : "Total"}</span><span>{fmt(t.total)}</span></div>
          {pays.length > 1 && (
            <div className="mt-2 space-y-0.5 border-t border-line pt-2 text-xs" data-pay-summary>
              {pays.map((p, i) => <Row key={i} k={`${p.label} (${Math.round(p.percent * 100) / 100}%)`} v={fmt(p.amount)} />)}
            </div>
          )}
          {t.profit < 0 && <p className="text-xs text-bad">The price is below your cost.</p>}
        </section>

        {editable && <button className="btn w-full" disabled={pending}>{pending ? "Saving…" : "Save quote"}</button>}
        {state?.error && <p className="text-sm text-bad">{state.error}</p>}
        {state?.ok && <p className="text-sm text-good">{state.ok}</p>}
      </aside>
    </form>
  );
}

function Row({ k, v, strong, tone }: { k: string; v: string; strong?: boolean; tone?: "good" | "bad" }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? "font-semibold" : ""}`}>
      <span className={strong ? "" : "text-muted"}>{k}</span>
      <span className={tone === "bad" ? "text-bad" : tone === "good" ? "text-good" : ""}>{v}</span>
    </div>
  );
}
