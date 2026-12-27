import { realInvoice, realJob, realLead, realPayment } from "./test-mode";
import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business } from "@/db/schema";

const { businesses, leads, jobs, invoices, payments, scheduleEvents, contacts } = schema;

import { RANGES, type RangeKey } from "./ranges";
import { crewFor } from "./staff";
export { RANGES, type RangeKey };

export function resolveRange(key: string | undefined): { key: RangeKey; from: Date; to: Date } {
  const now = new Date();
  const to = new Date(now.getTime() + 1000); // inclusive of "now"
  const k = (RANGES.find((r) => r.key === key)?.key ?? "ytd") as RangeKey;
  let from: Date;
  switch (k) {
    case "30d":
      from = new Date(now.getTime() - 30 * 864e5);
      break;
    case "mtd":
      from = new Date(now.getFullYear(), now.getMonth(), 1);
      break;
    case "qtd":
      from = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1);
      break;
    case "12m":
      from = new Date(now.getFullYear(), now.getMonth() - 11, 1);
      break;
    case "all":
      from = new Date(2000, 0, 1);
      break;
    default:
      from = new Date(now.getFullYear(), 0, 1);
  }
  return { key: k, from, to };
}

export type BusinessMetrics = {
  collected: number; // payments received in range
  invoiced: number; // invoices issued in range (non-void)
  wonValue: number; // contract value of jobs won (created) in range; deleted jobs drop out
  jobsWon: number; // jobs won (created) in range
  wonCount: number; // requests won in range (for the close rate)
  lostCount: number;
  newLeads: number;
  pipelineValue: number; // open leads, any age
  openLeads: number;
  outstanding: number; // unpaid balance on sent/partial invoices
  overdue: number;
  activeJobs: number;
  completedRevenue: number; // contract value of jobs completed in range
  completedCost: number;
};

const n = (v: unknown) => Number(v ?? 0);

export async function businessMetrics(businessId: string, from: Date, to: Date): Promise<BusinessMetrics> {
  const fromD = from.toISOString().slice(0, 10);
  const toD = to.toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  // Raw sql`` fragments need strings, not Date objects, with the postgres-js driver.
  const fromTs = sql`${from.toISOString()}::timestamptz`;
  const toTs = sql`${to.toISOString()}::timestamptz`;

  const [pay, inv, leadAgg, pipe, ar, jobAgg] = await Promise.all([
    db
      .select({ v: sql`coalesce(sum(${payments.amount}),0)` })
      .from(payments)
      .where(and(eq(payments.businessId, businessId), gte(payments.receivedAt, from), lt(payments.receivedAt, to), realPayment)),
    db
      .select({ v: sql`coalesce(sum(${invoices.amount}),0)` })
      .from(invoices)
      .where(
        and(
          eq(invoices.businessId, businessId),
          sql`${invoices.status} <> 'void'`,
          sql`${invoices.issuedAt} between ${fromD} and ${toD}`,
          realInvoice,
        ),
      ),
    db
      .select({
        newLeads: sql`count(*) filter (where ${leads.createdAt} >= ${fromTs} and ${leads.createdAt} < ${toTs})`,
        wonCount: sql`count(*) filter (where ${leads.stage} = 'won' and ${leads.closedAt} >= ${fromTs} and ${leads.closedAt} < ${toTs})`,
        lostCount: sql`count(*) filter (where ${leads.stage} = 'lost' and ${leads.closedAt} >= ${fromTs} and ${leads.closedAt} < ${toTs})`,
      })
      .from(leads)
      .where(and(eq(leads.businessId, businessId), realLead)),
    db
      .select({ c: sql`count(*)`, v: sql`coalesce(sum(${leads.estimatedValue}),0)` })
      .from(leads)
      .where(and(eq(leads.businessId, businessId), sql`${leads.stage} not in ('won','lost')`, realLead)),
    db.execute(sql`
      select
        coalesce(sum(i.amount - coalesce(p.paid,0)),0) as outstanding,
        coalesce(sum(i.amount - coalesce(p.paid,0)) filter (where i.due_at < ${today}),0) as overdue
      from invoices i
      left join (select invoice_id, sum(amount) paid from payments group by invoice_id) p on p.invoice_id = i.id
      where i.business_id = ${businessId} and i.status in ('sent','partial')
        and not exists (select 1 from jobs tj join leads tl on tl.id = tj.lead_id where tj.id = i.job_id and tl.is_test)`),
    db
      .select({
        active: sql`count(*) filter (where ${jobs.status} in ('scheduled','in_progress'))`,
        won: sql`count(*) filter (where ${jobs.createdAt} >= ${fromTs} and ${jobs.createdAt} < ${toTs})`,
        wonValue: sql`coalesce(sum(${jobs.contractValue}) filter (where ${jobs.createdAt} >= ${fromTs} and ${jobs.createdAt} < ${toTs}),0)`,
        rev: sql`coalesce(sum(${jobs.contractValue}) filter (where ${jobs.status} in ('completed','closed') and ${jobs.endDate} between ${fromD} and ${toD}),0)`,
        cost: sql`coalesce(sum(${jobs.actualCost}) filter (where ${jobs.status} in ('completed','closed') and ${jobs.endDate} between ${fromD} and ${toD}),0)`,
      })
      .from(jobs)
      .where(and(eq(jobs.businessId, businessId), realJob)),
  ]);

  const arRow = (ar as unknown as Record<string, unknown>[])[0] ?? {};
  return {
    collected: n(pay[0]?.v),
    invoiced: n(inv[0]?.v),
    newLeads: n(leadAgg[0]?.newLeads),
    wonCount: n(leadAgg[0]?.wonCount),
    wonValue: n(jobAgg[0]?.wonValue),
    jobsWon: n(jobAgg[0]?.won),
    lostCount: n(leadAgg[0]?.lostCount),
    openLeads: n(pipe[0]?.c),
    pipelineValue: n(pipe[0]?.v),
    outstanding: n(arRow.outstanding),
    overdue: n(arRow.overdue),
    activeJobs: n(jobAgg[0]?.active),
    completedRevenue: n(jobAgg[0]?.rev),
    completedCost: n(jobAgg[0]?.cost),
  };
}

export function sumMetrics(list: BusinessMetrics[]): BusinessMetrics {
  const keys = Object.keys(list[0] ?? {}) as (keyof BusinessMetrics)[];
  const out = {} as BusinessMetrics;
  for (const k of keys) out[k] = list.reduce((s, m) => s + m[k], 0);
  if (!list.length)
    return {
      collected: 0, invoiced: 0, wonValue: 0, jobsWon: 0, wonCount: 0, lostCount: 0, newLeads: 0, pipelineValue: 0,
      openLeads: 0, outstanding: 0, overdue: 0, activeJobs: 0, completedRevenue: 0, completedCost: 0,
    };
  return out;
}

export const closeRate = (m: BusinessMetrics) =>
  m.wonCount + m.lostCount === 0 ? null : m.wonCount / (m.wonCount + m.lostCount);

export const grossMargin = (m: BusinessMetrics) =>
  m.completedRevenue === 0 ? null : (m.completedRevenue - m.completedCost) / m.completedRevenue;

export const avgJob = (m: BusinessMetrics) => (m.jobsWon === 0 ? null : m.wonValue / m.jobsWon);

/** Cash collected per month per business, last 12 months. */
export async function monthlyCollected(businessIds: string[]) {
  if (!businessIds.length) return { months: [] as string[], series: {} as Record<string, number[]> };
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() - 11, 1);
  const rows = await db
    .select({
      businessId: payments.businessId,
      month: sql<string>`to_char(date_trunc('month', ${payments.receivedAt}), 'YYYY-MM')`,
      total: sql`sum(${payments.amount})`,
    })
    .from(payments)
    .where(and(inArray(payments.businessId, businessIds), gte(payments.receivedAt, start), realPayment))
    .groupBy(payments.businessId, sql`2`);
  const months: string[] = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
    months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  const series: Record<string, number[]> = {};
  for (const id of businessIds) series[id] = months.map(() => 0);
  for (const r of rows) {
    const idx = months.indexOf(r.month);
    if (idx >= 0) series[r.businessId][idx] = n(r.total);
  }
  return { months, series };
}

/** Per month for the last 12 months (all the given businesses together): sales won, new leads, leads won. */
export async function monthlyTrends(businessIds: string[]) {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() - 11, 1);
  const months: string[] = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
    months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  const zero = () => months.map(() => 0);
  const out = { months, won: zero(), wonCount: zero(), newLeads: zero() };
  if (!businessIds.length) return out;
  const [won, created] = await Promise.all([
    db.select({ month: sql<string>`to_char(date_trunc('month', ${leads.closedAt}), 'YYYY-MM')`, value: sql`coalesce(sum(${leads.estimatedValue}),0)`, count: sql`count(*)` })
      .from(leads).where(and(inArray(leads.businessId, businessIds), eq(leads.stage, "won"), gte(leads.closedAt, start), realLead)).groupBy(sql`1`),
    db.select({ month: sql<string>`to_char(date_trunc('month', ${leads.createdAt}), 'YYYY-MM')`, count: sql`count(*)` })
      .from(leads).where(and(inArray(leads.businessId, businessIds), gte(leads.createdAt, start), realLead)).groupBy(sql`1`),
  ]);
  for (const r of won) { const i = months.indexOf(r.month); if (i >= 0) { out.won[i] = n(r.value); out.wonCount[i] = n(r.count); } }
  for (const r of created) { const i = months.indexOf(r.month); if (i >= 0) out.newLeads[i] = n(r.count); }
  return out;
}

/** How new leads reached the business (website form, chat, text, call, email, added by the team), with wins. */
export async function leadsByChannel(businessIds: string[], from: Date, to: Date) {
  if (!businessIds.length) return [];
  const rows = await db
    .select({ channel: LEAD_CHANNEL_SQL, count: sql`count(*)`, won: sql`count(*) filter (where ${leads.stage} = 'won')`, wonValue: sql`coalesce(sum(${leads.estimatedValue}) filter (where ${leads.stage} = 'won'),0)` })
    .from(leads)
    .where(and(inArray(leads.businessId, businessIds), gte(leads.createdAt, from), lt(leads.createdAt, to), realLead))
    .groupBy(sql`1`);
  return rows.map((r) => ({ channel: r.channel, count: n(r.count), won: n(r.won), wonValue: n(r.wonValue) })).sort((a, b) => b.count - a.count);
}

/** A lead's marketing source: ad click ids win over the picked source (a Google Ads click is "google"). */
export const LEAD_SOURCE_SQL = sql<string>`case
  when ${leads.attribution}->>'gclid' is not null then 'google'
  when ${leads.attribution}->>'fbclid' is not null then 'facebook'
  else ${leads.source}::text end`;

export const SPEND_SOURCES: [string, string][] = [
  ["google", "Google Ads & Business Profile"], ["lsa", "Google Local Services Ads"], ["facebook", "Facebook ads"], ["instagram", "Instagram ads"],
  ["angi", "Angi / HomeStars / lead sites"], ["website", "Website & SEO"], ["referral", "Referral rewards"], ["other", "Flyers, signs, other"],
];

export type EfficiencyRow = { source: string; spend: number; leads: number; won: number; wonValue: number };
/** Marketing spend against the leads and sales each source brought in (spend counts whole months in the range). */
export async function marketingEfficiency(businessIds: string[], from: Date, to: Date) {
  if (!businessIds.length) return { rows: [] as EfficiencyRow[], spend: 0, paidLeads: 0, paidWon: 0, paidValue: 0, freeLeads: 0, freeValue: 0 };
  const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const last = new Date(to.getTime() - 1);
  const [spend, got] = await Promise.all([
    db.select({ source: schema.marketingSpend.source, total: sql`sum(${schema.marketingSpend.amount})` }).from(schema.marketingSpend)
      .where(and(inArray(schema.marketingSpend.businessId, businessIds), gte(schema.marketingSpend.month, ym(from)), sql`${schema.marketingSpend.month} <= ${ym(last)}`))
      .groupBy(schema.marketingSpend.source),
    db.select({ source: LEAD_SOURCE_SQL, count: sql`count(*)`, won: sql`count(*) filter (where ${leads.stage} = 'won')`, wonValue: sql`coalesce(sum(${leads.estimatedValue}) filter (where ${leads.stage} = 'won'),0)` })
      .from(leads).where(and(inArray(leads.businessId, businessIds), gte(leads.createdAt, from), lt(leads.createdAt, to), realLead)).groupBy(sql`1`),
  ]);
  const by = new Map<string, EfficiencyRow>();
  const row = (k: string) => by.get(k) ?? (by.set(k, { source: k, spend: 0, leads: 0, won: 0, wonValue: 0 }), by.get(k)!);
  for (const r of spend) row(r.source).spend = n(r.total);
  for (const r of got) Object.assign(row(r.source), { leads: n(r.count), won: n(r.won), wonValue: n(r.wonValue) });
  const rows = [...by.values()].sort((a, b) => b.spend - a.spend || b.leads - a.leads);
  const paid = rows.filter((r) => r.spend > 0);
  const free = rows.filter((r) => r.spend === 0);
  return {
    rows,
    spend: paid.reduce((s, r) => s + r.spend, 0),
    paidLeads: paid.reduce((s, r) => s + r.leads, 0), paidWon: paid.reduce((s, r) => s + r.won, 0), paidValue: paid.reduce((s, r) => s + r.wonValue, 0),
    freeLeads: free.reduce((s, r) => s + r.leads, 0), freeValue: free.reduce((s, r) => s + r.wonValue, 0),
  };
}

export type FunnelRow = { key: string; leads: number; quoted: number; jobs: number; jobValue: number; collected: number };
/**
 * For leads created in the range, grouped by marketing source and by how they reached you: how many got
 * a quote, how many became a job, the jobs' value and the money collected on them so far.
 */
export async function leadFunnel(businessIds: string[], from: Date, to: Date): Promise<{ bySource: FunnelRow[]; byChannel: FunnelRow[] }> {
  if (!businessIds.length) return { bySource: [], byChannel: [] };
  const run = (key: typeof LEAD_SOURCE_SQL) => db.execute(sql`
    with l as (
      select ${leads.id} as id, ${key} as k from ${leads}
      where ${inArray(leads.businessId, businessIds)} and ${leads.createdAt} >= ${from.toISOString()}::timestamptz and ${leads.createdAt} < ${to.toISOString()}::timestamptz and not ${leads.isTest}
    ), j as (
      select j.id, j.lead_id, j.contract_value from jobs j where j.lead_id in (select id from l)
    )
    select l.k as key,
      count(*)::int as leads,
      count(*) filter (where exists (select 1 from quotes q where q.lead_id = l.id and q.status <> 'draft') or exists (select 1 from j where j.lead_id = l.id))::int as quoted,
      count(*) filter (where exists (select 1 from j where j.lead_id = l.id))::int as jobs,
      coalesce((select sum(j.contract_value) from j join l l2 on l2.id = j.lead_id where l2.k = l.k), 0)::bigint as job_value,
      coalesce((select sum(p.amount) from payments p join invoices i on i.id = p.invoice_id join j on j.id = i.job_id join l l3 on l3.id = j.lead_id where l3.k = l.k), 0)::bigint as collected
    from l group by l.k`) as unknown as Promise<{ key: string; leads: number; quoted: number; jobs: number; job_value: string | number; collected: string | number }[]>;
  const [a, b] = await Promise.all([run(LEAD_SOURCE_SQL), run(LEAD_CHANNEL_SQL)]);
  const map = (rows: Awaited<ReturnType<typeof run>>) => rows
    .map((r) => ({ key: r.key, leads: n(r.leads), quoted: n(r.quoted), jobs: n(r.jobs), jobValue: n(r.job_value), collected: n(r.collected) }))
    .sort((x, y) => y.jobs - x.jobs || y.leads - x.leads);
  return { bySource: map(a), byChannel: map(b) };
}

export async function leadsBySource(businessIds: string[], from: Date, to: Date) {
  if (!businessIds.length) return [];
  const rows = await db
    .select({
      source: leads.source,
      count: sql`count(*)`,
      won: sql`count(*) filter (where ${leads.stage} = 'won')`,
      wonValue: sql`coalesce(sum(${leads.estimatedValue}) filter (where ${leads.stage} = 'won'),0)`,
    })
    .from(leads)
    .where(and(inArray(leads.businessId, businessIds), gte(leads.createdAt, from), lt(leads.createdAt, to), realLead))
    .groupBy(leads.source);
  return rows
    .map((r) => ({ source: r.source, count: n(r.count), won: n(r.won), wonValue: n(r.wonValue) }))
    .sort((a, b) => b.count - a.count);
}

export async function upcomingEvents(businessIds: string[], days = 7) {
  if (!businessIds.length) return [];
  const now = new Date();
  const end = new Date(now.getTime() + days * 864e5);
  const rows = await db
    .select({
      id: scheduleEvents.id,
      title: scheduleEvents.title,
      type: scheduleEvents.type,
      startsAt: scheduleEvents.startsAt,
      endsAt: scheduleEvents.endsAt,
      assignee: scheduleEvents.assignee,
      businessId: scheduleEvents.businessId,
      contactFirst: contacts.firstName,
      contactLast: contacts.lastName,
    })
    .from(scheduleEvents)
    .leftJoin(contacts, eq(contacts.id, scheduleEvents.contactId))
    .where(
      and(
        inArray(scheduleEvents.businessId, businessIds),
        gte(scheduleEvents.endsAt, now),
        lt(scheduleEvents.startsAt, end),
      ),
    )
    .orderBy(asc(scheduleEvents.startsAt))
    .limit(20);
  // Who's on each one: "Sam (Driver), Ana (Painter)".
  const crews = await crewFor(rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, crew: (crews.get(r.id) ?? []).map((c) => `${c.name.split(" ")[0]}${c.role ? ` (${c.role})` : ""}`).join(", ") }));
}

export async function activeBusinesses(): Promise<Business[]> {
  return db.select().from(businesses).where(eq(businesses.archived, false)).orderBy(asc(businesses.createdAt));
}

/* ---------------- marketing ---------------- */

export type MarketingMetrics = {
  visits: number; // visits (sessions)
  pageViews: number;
  websiteLeads: number; // website forms + website chat leads
  chats: number;
  textsIn: number;
  textsAutoReplied: number;
  emailsIn: number;
  calls: number;
  callsAnswered: number;
  callsMissed: number; // includes voicemails
  voicemails: number;
  textBacks: number;
  aiBookings: number;
  sources: Record<string, number>; // visits by source
  leadChannels: Record<string, number>; // leads by how they reached you
};

export const LEAD_CHANNEL_SQL = sql<string>`case
  when ${leads.attribution}->>'formName' = 'sms' then 'Text message'
  when ${leads.attribution}->>'formName' = 'phone-call' then 'Phone call'
  when ${leads.attribution}->>'formName' = 'email' then 'Email'
  when ${leads.attribution}->>'formName' = 'chat-assistant' then 'Website chat'
  when ${leads.attribution}->>'channel' in ('site','embed','hosted','api') then 'Website form'
  else 'Added by team' end`;

export async function marketingMetrics(businessId: string, from: Date, to: Date): Promise<MarketingMetrics> {
  const f = from.toISOString();
  const t = to.toISOString();
  const { siteVisits, inboxMessages, calls, chatConversations } = schema;
  const [v, src, l, ch, msg, cl, booked] = await Promise.all([
    db.select({ visits: sql`count(distinct ${siteVisits.sessionId})`, views: sql`count(*)` }).from(siteVisits)
      .where(and(eq(siteVisits.businessId, businessId), sql`${siteVisits.createdAt} >= ${f}::timestamptz and ${siteVisits.createdAt} < ${t}::timestamptz`)),
    db.select({ source: siteVisits.source, n: sql`count(distinct ${siteVisits.sessionId})` }).from(siteVisits)
      .where(and(eq(siteVisits.businessId, businessId), sql`${siteVisits.createdAt} >= ${f}::timestamptz and ${siteVisits.createdAt} < ${t}::timestamptz`))
      .groupBy(siteVisits.source),
    db.select({ channel: LEAD_CHANNEL_SQL, n: sql`count(*)` }).from(leads)
      .where(and(eq(leads.businessId, businessId), sql`${leads.createdAt} >= ${f}::timestamptz and ${leads.createdAt} < ${t}::timestamptz`))
      .groupBy(sql`1`),
    db.select({ n: sql`count(*)` }).from(chatConversations)
      .where(and(eq(chatConversations.businessId, businessId), eq(chatConversations.channel, "web"), sql`${chatConversations.createdAt} >= ${f}::timestamptz and ${chatConversations.createdAt} < ${t}::timestamptz`)),
    db.select({
      textsIn: sql`count(*) filter (where ${inboxMessages.channel} = 'sms' and ${inboxMessages.direction} = 'in')`,
      textsAi: sql`count(*) filter (where ${inboxMessages.channel} = 'sms' and ${inboxMessages.author} = 'assistant')`,
      emailsIn: sql`count(*) filter (where ${inboxMessages.channel} = 'email' and ${inboxMessages.direction} = 'in')`,
    }).from(inboxMessages)
      .where(and(eq(inboxMessages.businessId, businessId), sql`${inboxMessages.createdAt} >= ${f}::timestamptz and ${inboxMessages.createdAt} < ${t}::timestamptz`)),
    db.select({
      total: sql`count(*)`,
      answered: sql`count(*) filter (where ${calls.status} = 'answered')`,
      missed: sql`count(*) filter (where ${calls.status} in ('missed','voicemail'))`,
      voicemail: sql`count(*) filter (where ${calls.status} = 'voicemail')`,
      textBacks: sql`count(*) filter (where ${calls.textedBack})`,
    }).from(calls)
      .where(and(eq(calls.businessId, businessId), sql`${calls.createdAt} >= ${f}::timestamptz and ${calls.createdAt} < ${t}::timestamptz`)),
    db.select({ n: sql`count(*)` }).from(chatConversations)
      .where(and(eq(chatConversations.businessId, businessId), eq(chatConversations.status, "booked"), sql`${chatConversations.updatedAt} >= ${f}::timestamptz and ${chatConversations.updatedAt} < ${t}::timestamptz`)),
  ]);
  const leadChannels = Object.fromEntries(l.map((r) => [r.channel, n(r.n)]));
  return {
    visits: n(v[0]?.visits),
    pageViews: n(v[0]?.views),
    websiteLeads: (leadChannels["Website form"] ?? 0) + (leadChannels["Website chat"] ?? 0),
    chats: n(ch[0]?.n),
    textsIn: n(msg[0]?.textsIn),
    textsAutoReplied: n(msg[0]?.textsAi),
    emailsIn: n(msg[0]?.emailsIn),
    calls: n(cl[0]?.total),
    callsAnswered: n(cl[0]?.answered),
    callsMissed: n(cl[0]?.missed),
    voicemails: n(cl[0]?.voicemail),
    textBacks: n(cl[0]?.textBacks),
    aiBookings: n(booked[0]?.n),
    sources: Object.fromEntries(src.map((r) => [r.source, n(r.n)])),
    leadChannels,
  };
}

export function sumMarketing(list: MarketingMetrics[]): MarketingMetrics {
  const out: MarketingMetrics = {
    visits: 0, pageViews: 0, websiteLeads: 0, chats: 0, textsIn: 0, textsAutoReplied: 0, emailsIn: 0, calls: 0,
    callsAnswered: 0, callsMissed: 0, voicemails: 0, textBacks: 0, aiBookings: 0, sources: {}, leadChannels: {},
  };
  for (const m of list) {
    for (const k of Object.keys(out) as (keyof MarketingMetrics)[]) {
      if (k === "sources" || k === "leadChannels") {
        for (const [name, v] of Object.entries(m[k])) out[k][name] = (out[k][name] ?? 0) + v;
      } else (out[k] as number) += m[k] as number;
    }
  }
  return out;
}
