import Link from "next/link";
import type { Business } from "@/db/schema";
import { label, money, pct } from "@/lib/format";
import { SPEND_SOURCES, type EfficiencyRow } from "@/lib/metrics";
import { Kpi } from "./Kpi";
import { RevenueChart } from "./RevenueChart";

const monthName = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: "short", year: "2-digit" });
};
const change = (now: number, before: number) => (before > 0 ? (now - before) / before : null);
const arrow = (v: number | null) => (v === null ? "" : `${v >= 0 ? "▲" : "▼"} ${Math.abs(Math.round(v * 100))}%`);
/** Spend channel names (where money went). */
export const sourceName = (k: string) => SPEND_SOURCES.find(([s]) => s === k)?.[1].split(" (")[0] ?? label(k);
/** Lead source names (how a customer found you). */
const LEAD_LABEL: Record<string, string> = { website: "Website", referral: "Referral", google: "Google", facebook: "Facebook", instagram: "Instagram", angi: "Angi / HomeStars", repeat: "Repeat customer", walk_in: "Walk-in", phone: "Phone", other: "Other" };
export const leadSourceName = (k: string) => LEAD_LABEL[k] ?? label(k);

/** Cash collected and sales won by month, with how this month and quarter compare. */
export function RevenueTrends({ list, monthly, trends }: {
  list: Business[];
  monthly: { months: string[]; series: Record<string, number[]> };
  trends: { months: string[]; won: number[]; wonCount: number[]; newLeads: number[] };
}) {
  const collected = monthly.months.map((_, i) => list.reduce((s, b) => s + (monthly.series[b.id]?.[i] ?? 0), 0));
  const sum = (a: number[], from: number, to: number) => a.slice(from, to).reduce((s, v) => s + v, 0);
  const thisM = collected[11] ?? 0;
  const lastM = collected[10] ?? 0;
  const q = sum(collected, 9, 12);
  const pq = sum(collected, 6, 9);
  const year = sum(collected, 0, 12);
  const best = collected.reduce((bi, v, i) => (v > collected[bi] ? i : bi), 0);
  const mom = change(thisM, lastM);
  const qoq = change(q, pq);
  return (
    <section className="card space-y-4" data-revenue-trends>
      <div className="card-title">Revenue trends</div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="This month (collected)" value={money(thisM)} sub={`${arrow(mom) || "—"} vs ${money(lastM, true)} last month`} tone={mom === null ? undefined : mom >= 0 ? "good" : "bad"} />
        <Kpi label="Last 3 months" value={money(q)} sub={`${arrow(qoq) || "—"} vs the 3 months before`} tone={qoq === null ? undefined : qoq >= 0 ? "good" : "bad"} />
        <Kpi label="Last 12 months" value={money(year)} sub={`${money(year / 12, true)} a month on average`} />
        <Kpi label="Best month" value={collected[best] ? money(collected[best]) : "—"} sub={collected[best] ? monthName(monthly.months[best]) : "no payments yet"} />
      </div>
      <RevenueChart months={monthly.months} series={list.map((b) => ({ id: b.id, name: b.name, color: b.color, values: monthly.series[b.id] ?? [] }))} />
      <details className="text-sm">
        <summary className="cursor-pointer text-accent">Month by month</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr><th>Month</th><th className="text-right">Collected</th><th className="text-right">Sales won</th><th className="text-right">Jobs won</th><th className="text-right">New leads</th></tr>
            </thead>
            <tbody>
              {[...trends.months.keys()].reverse().map((i) => (
                <tr key={trends.months[i]}>
                  <td>{monthName(trends.months[i])}</td>
                  <td className="text-right">{money(collected[i])}</td>
                  <td className="text-right">{money(trends.won[i])}</td>
                  <td className="text-right">{trends.wonCount[i]}</td>
                  <td className="text-right">{trends.newLeads[i]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

type Row = { key: string; count: number; won: number; wonValue: number };

function SourceBars({ list, total }: { list: Row[]; total: number }) {
  const max = Math.max(1, ...list.map((r) => r.count));
  return (
    <>
      {list.map((r) => (
        <div key={r.key} className="text-sm">
          <div className="flex justify-between gap-2">
            <span>{r.key} <span className="text-xs text-muted">{pct(total ? r.count / total : null)}</span></span>
            <span className="text-right text-muted">{r.count} lead{r.count === 1 ? "" : "s"} · {r.won} won ({pct(r.count ? r.won / r.count : null)}) · {money(r.wonValue, true)}</span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-bg"><div className="h-1.5 rounded-full bg-accent" style={{ width: `${(r.count / max) * 100}%` }} /></div>
        </div>
      ))}
    </>
  );
}

/** Where leads come from (marketing source) and how they reached you, with what each turned into. */
export function LeadSources({ sources, channels }: { sources: { source: string; count: number; won: number; wonValue: number }[]; channels: { channel: string; count: number; won: number; wonValue: number }[] }) {
  const total = sources.reduce((s, r) => s + r.count, 0);
  return (
    <section className="card space-y-4" data-lead-sources>
      <div className="card-title">Where your leads come from</div>
      {total === 0 ? <p className="text-sm text-muted">No leads in this period.</p> : (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-2">
            <div className="text-xs font-semibold uppercase text-muted">Marketing source</div>
            <SourceBars total={total} list={sources.map((s) => ({ ...s, key: leadSourceName(s.source) }))} />
          </div>
          <div className="space-y-2">
            <div className="text-xs font-semibold uppercase text-muted">How they reached you</div>
            <SourceBars total={total} list={channels.map((c) => ({ ...c, key: c.channel }))} />
          </div>
        </div>
      )}
    </section>
  );
}

export type Efficiency = { rows: EfficiencyRow[]; spend: number; paidLeads: number; paidWon: number; paidValue: number; freeLeads: number; freeValue: number };

/** Dollars spent on marketing against the leads and sales they brought in. */
export function MarketingEfficiency({ e, spendHref }: { e: Efficiency; spendHref?: string }) {
  const perDollar = e.spend ? e.paidValue / e.spend : null;
  const roi = e.spend ? (e.paidValue - e.spend) / e.spend : null;
  return (
    <section className="card space-y-4" data-marketing-efficiency>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="card-title">Marketing efficiency</div>
        {spendHref && <Link href={spendHref} className="text-xs text-accent hover:underline">{e.spend ? "Add or edit spend" : "Enter what you spend on marketing"} →</Link>}
      </div>
      {!e.spend ? (
        <p className="text-sm text-muted">
          Enter your monthly marketing spend (Google Ads, Facebook ads, Angi, flyers…) on Social → Stats to see cost per lead, cost per job won and how much each dollar brings back.
          {e.freeLeads ? ` So far this period: ${e.freeLeads} leads and ${money(e.freeValue, true)} in sales from free sources.` : ""}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Kpi label="Marketing spend" value={money(e.spend, true)} sub={`${e.paidLeads} leads from paid sources`} />
            <Kpi label="Cost per lead" value={e.paidLeads ? money(e.spend / e.paidLeads) : "—"} sub="spend ÷ leads from those sources" />
            <Kpi label="Cost per job won" value={e.paidWon ? money(e.spend / e.paidWon) : "—"} sub={`${e.paidWon} jobs won`} />
            <Kpi label="Sales per $1 spent" value={perDollar === null ? "—" : `$${perDollar.toFixed(2)}`} sub={`${money(e.paidValue, true)} won from paid sources`} tone={perDollar === null ? undefined : perDollar >= 3 ? "good" : perDollar < 1 ? "bad" : undefined} />
            <Kpi label="Return on spend" value={roi === null ? "—" : `${Math.round(roi * 100)}%`} sub="(sales − spend) ÷ spend, before job costs" tone={roi === null ? undefined : roi >= 0 ? "good" : "bad"} />
          </div>
          <div className="overflow-x-auto">
            <table className="tbl text-sm">
              <thead>
                <tr><th>Source</th><th className="text-right">Spend</th><th className="text-right">Leads</th><th className="text-right">Cost / lead</th><th className="text-right">Won</th><th className="text-right">Cost / job</th><th className="text-right">Sales</th><th className="text-right">Per $1</th></tr>
              </thead>
              <tbody>
                {e.rows.map((r) => (
                  <tr key={r.source}>
                    <td>{r.spend ? sourceName(r.source) : leadSourceName(r.source)}{!r.spend && <span className="ml-1 text-xs text-good">free</span>}</td>
                    <td className="text-right">{r.spend ? money(r.spend, true) : "—"}</td>
                    <td className="text-right">{r.leads}</td>
                    <td className="text-right">{r.spend && r.leads ? money(r.spend / r.leads) : "—"}</td>
                    <td className="text-right">{r.won}</td>
                    <td className="text-right">{r.spend && r.won ? money(r.spend / r.won) : "—"}</td>
                    <td className="text-right">{money(r.wonValue, true)}</td>
                    <td className={`text-right ${r.spend ? (r.wonValue / r.spend >= 3 ? "text-good" : r.wonValue < r.spend ? "text-bad" : "") : ""}`}>{r.spend ? `$${(r.wonValue / r.spend).toFixed(2)}` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted">Sales are the quoted value of leads won in the period. A lead from a Google or Facebook ad click counts toward that source even if the customer didn&apos;t say how they found you. Spend counts whole months in the range.</p>
        </>
      )}
    </section>
  );
}
