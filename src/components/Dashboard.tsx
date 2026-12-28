import { LeadGenScorecard } from "@/components/LeadGenScorecard";
import { TodayQueue } from "@/components/TodayQueue";
import Link from "next/link";
import type { Business } from "@/db/schema";
import { money, pct, label, fmtDateTime } from "@/lib/format";
import {
  avgJob, businessMetrics, closeRate, grossMargin, leadFunnel, monthlyCollected, resolveRange,
  marketingEfficiency, monthlyTrends, sumMetrics, upcomingEvents,
} from "@/lib/metrics";
import { LeadSources, MarketingEfficiency, RevenueTrends } from "./BizInsights";
import { Kpi } from "./Kpi";
import { RangePicker } from "./RangePicker";
import { replySpeed, waitText } from "@/lib/speed";

/** Used by both the all-businesses overview and a single business's dashboard. */
export async function Dashboard({ title, subtitle, list, range }: { title: string; subtitle?: string; list: Business[]; range?: string }) {
  const r = resolveRange(range);
  const ids = list.map((b) => b.id);
  const [per, monthly, trends, funnel, efficiency, events, speed] = await Promise.all([
    Promise.all(list.map((b) => businessMetrics(b.id, r.from, r.to))),
    monthlyCollected(ids),
    monthlyTrends(ids),
    leadFunnel(ids, r.from, r.to),
    marketingEfficiency(ids, r.from, r.to),
    upcomingEvents(ids, 7),
    replySpeed(ids, r.from, r.to),
  ]);
  const t = sumMetrics(per);
  const byId = Object.fromEntries(list.map((b) => [b.id, b]));
  const multi = list.length > 1;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{title}</h1>
          {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
        </div>
        <RangePicker value={r.key} />
      </header>

      <TodayQueue list={list} />

      {/* The four numbers that matter most; the rest one tap away. */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Cash collected" value={money(t.collected)} sub={`${money(t.invoiced)} invoiced`} />
        <Kpi label="Sales won" value={money(t.wonValue)} sub={`${t.jobsWon} job${t.jobsWon === 1 ? "" : "s"} · ${pct(closeRate(t))} close rate`} />
        <Kpi label="Outstanding A/R" value={money(t.outstanding)} sub={`${money(t.overdue)} overdue`} tone={t.overdue > 0 ? "bad" : undefined} />
        <Kpi label="First reply to new leads" value={speed?.median == null ? "—" : waitText(speed.median)} sub={speed ? `typical · ${pct(speed.within5)} within 5 min${speed.never ? ` · ${speed.never} never answered` : ""}` : "no leads in period"} tone={speed && speed.median != null ? (speed.median <= 5 ? "good" : speed.median > 60 ? "bad" : undefined) : undefined} />
      </section>
      <details className="group" data-more-numbers>
        <summary className="cursor-pointer text-sm font-medium text-accent">More numbers: pipeline, jobs, margin</summary>
        <section className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Open pipeline" value={money(t.pipelineValue)} sub={`${t.openLeads} open leads · ${t.newLeads} new in period`} />
          <Kpi label="Close rate" value={pct(closeRate(t))} sub={`${t.wonCount} won / ${t.lostCount} lost · avg job ${avgJob(t) == null ? "—" : money(avgJob(t)!)}`} />
          <Kpi label="Active jobs" value={String(t.activeJobs)} sub="scheduled + in progress" />
          <Kpi label="Completed job revenue" value={money(t.completedRevenue)} sub="jobs finished in period" />
          <Kpi label="Gross margin" value={pct(grossMargin(t))} sub={`${money(t.completedRevenue - t.completedCost)} gross profit`} tone={(grossMargin(t) ?? 1) < 0.2 ? "bad" : "good"} />
          {speed && <Kpi label="Leads answered within 1 hour" value={pct(speed.within60)} sub={`${speed.leads} new leads in period`} />}
        </section>
      </details>

      {!multi && <LeadGenScorecard b={list[0]} />}

      <RevenueTrends list={list} monthly={monthly} trends={trends} />

      <LeadSources funnel={funnel} />

      <MarketingEfficiency e={efficiency} spendHref={multi ? undefined : `/b/${list[0].slug}/social/stats#spend`} />

      {multi && (
        <section className="card overflow-x-auto p-0">
          <div className="card-title px-4 pt-4">By business</div>
          <table className="tbl">
            <thead>
              <tr>
                <th>Business</th>
                <th className="text-right">Collected</th>
                <th className="text-right">Won</th>
                <th className="text-right">Pipeline</th>
                <th className="text-right">Close rate</th>
                <th className="text-right">A/R</th>
                <th className="text-right">Margin</th>
                <th className="text-right">Active jobs</th>
              </tr>
            </thead>
            <tbody>
              {list.map((b, i) => (
                <tr key={b.id}>
                  <td>
                    <Link href={`/b/${b.slug}`} className="flex items-center gap-2 font-medium hover:underline">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: b.color }} />
                      {b.name}
                    </Link>
                  </td>
                  <td className="text-right">{money(per[i].collected)}</td>
                  <td className="text-right">{money(per[i].wonValue)}</td>
                  <td className="text-right">{money(per[i].pipelineValue)}</td>
                  <td className="text-right">{pct(closeRate(per[i]))}</td>
                  <td className={`text-right ${per[i].overdue > 0 ? "text-bad" : ""}`}>{money(per[i].outstanding)}</td>
                  <td className="text-right">{pct(grossMargin(per[i]))}</td>
                  <td className="text-right">{per[i].activeJobs}</td>
                </tr>
              ))}
              <tr className="font-semibold">
                <td>Total</td>
                <td className="text-right">{money(t.collected)}</td>
                <td className="text-right">{money(t.wonValue)}</td>
                <td className="text-right">{money(t.pipelineValue)}</td>
                <td className="text-right">{pct(closeRate(t))}</td>
                <td className="text-right">{money(t.outstanding)}</td>
                <td className="text-right">{pct(grossMargin(t))}</td>
                <td className="text-right">{t.activeJobs}</td>
              </tr>
            </tbody>
          </table>
        </section>
      )}

      <section className="grid gap-4">
        <div className="card">
          <div className="card-title">Next 7 days</div>
          {events.length === 0 && <p className="text-sm text-muted">Nothing scheduled.</p>}
          <ul className="divide-y divide-line">
            {events.map((e) => (
              <li key={e.id} className="flex items-start gap-3 py-2 text-sm">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: byId[e.businessId]?.color }} />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{e.title}</div>
                  <div className="text-xs text-muted">
                    {fmtDateTime(e.startsAt)} · {label(e.type)}
                    {!e.crew && e.assignee ? ` · ${e.assignee}` : ""}
                    {multi ? ` · ${byId[e.businessId]?.name}` : ""}
                  </div>
                  <div className="text-xs">{e.crew ? <span>👷 {e.crew}</span> : e.type === "job_work" ? <span className="text-bad">No crew assigned</span> : null}</div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}
