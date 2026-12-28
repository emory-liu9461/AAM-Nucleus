import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business } from "@/db/schema";
import { businessTz, localDay } from "./calendar";
import { moneyExact } from "./format";
import { invoicePaidSql } from "./job-paid";
import { unansweredLeads, waitText } from "./speed";

/*
 * "Today": everything that needs a person, from every tab, in one list with the one action that
 * moves it on. Items drop off by themselves once they're done (nothing to tick here).
 */

export type TodayItem = { key: string; group: "reply" | "approve" | "schedule" | "money" | "sell" | "watch"; title: string; detail?: string; href: string; action: string; urgent?: boolean };

/** How the customer last heard from us (text or email), so the next message goes the same way. */
export async function lastChannel(contactId: string): Promise<"sms" | "email" | null> {
  const [m] = await db.select({ channel: schema.inboxMessages.channel }).from(schema.inboxMessages)
    .where(and(eq(schema.inboxMessages.contactId, contactId), eq(schema.inboxMessages.direction, "out"), sql`${schema.inboxMessages.channel} in ('sms','email')`))
    .orderBy(desc(schema.inboxMessages.createdAt)).limit(1);
  return (m?.channel as "sms" | "email" | undefined) ?? null;
}

export async function todayQueue(b: Business): Promise<TodayItem[]> {
  const base = `/b/${b.slug}`;
  const today = localDay(new Date(), businessTz(b));
  const name = sql<string>`coalesce(nullif(trim(concat(${schema.contacts.firstName}, ' ', ${schema.contacts.lastName})), ''), ${schema.contacts.phone}, ${schema.contacts.email}, 'Customer')`;
  const { quotes, jobs, invoices, socialPosts, changeOrders, prospects } = schema;

  const [leads, waiting, draftQuotes, approvedQuotes, toPlan, toSend, changeAsked, overdue, posts, cos, prospectCounts, weather] = await Promise.all([
    unansweredLeads(b.id),
    db.execute(sql`
      select x.conversation_id as id, x.body, x.name, extract(epoch from now() - x.created_at)::int / 60 as minutes from (
        select distinct on (m.conversation_id) m.conversation_id, m.author, m.body, m.created_at,
          coalesce(nullif(trim(concat(c.first_name, ' ', c.last_name)), ''), c.phone, c.email, 'Someone') as name
        from inbox_messages m left join contacts c on c.id = m.contact_id
        where m.business_id = ${b.id} and m.created_at > now() - interval '7 days'
        order by m.conversation_id, m.created_at desc
      ) x where x.author = 'customer' order by x.created_at asc limit 15`) as unknown as Promise<{ id: string; body: string; name: string; minutes: number }[]>,
    db.select({ id: quotes.id, number: quotes.number, title: quotes.title, total: quotes.total, name }).from(quotes).innerJoin(schema.contacts, eq(schema.contacts.id, quotes.contactId))
      .where(and(eq(quotes.businessId, b.id), eq(quotes.status, "draft"), eq(quotes.revisesJob, false))).orderBy(quotes.createdAt).limit(10),
    db.select({ id: quotes.id, number: quotes.number, title: quotes.title, total: quotes.total, name }).from(quotes).innerJoin(schema.contacts, eq(schema.contacts.id, quotes.contactId))
      .where(and(eq(quotes.businessId, b.id), eq(quotes.status, "approved"), isNull(quotes.sentAt))).limit(10),
    db.select({ id: jobs.id, name: jobs.name }).from(jobs).where(and(eq(jobs.businessId, b.id), eq(jobs.status, "scheduled"), isNull(jobs.checklistApprovedAt))).orderBy(jobs.createdAt).limit(10),
    db.select({ id: jobs.id, name: jobs.name }).from(jobs).where(and(eq(jobs.businessId, b.id), eq(jobs.status, "scheduled"), isNotNull(jobs.checklistApprovedAt), isNull(jobs.scheduleSentAt))).limit(10),
    db.select({ id: jobs.id, name: jobs.name, reply: jobs.scheduleReply }).from(jobs).where(and(eq(jobs.businessId, b.id), eq(jobs.status, "scheduled"), isNotNull(jobs.scheduleReply), isNull(jobs.scheduleConfirmedAt))).limit(10),
    db.select({ id: invoices.id, number: invoices.number, amount: invoices.amount, paid: invoicePaidSql, dueAt: invoices.dueAt, name }).from(invoices).innerJoin(schema.contacts, eq(schema.contacts.id, invoices.contactId))
      .where(and(eq(invoices.businessId, b.id), sql`${invoices.status} in ('sent','partial')`, sql`${invoices.dueAt} < ${today}`)).orderBy(invoices.dueAt).limit(10),
    db.select({ id: socialPosts.id, caption: socialPosts.caption }).from(socialPosts).where(and(eq(socialPosts.businessId, b.id), eq(socialPosts.status, "draft"), isNotNull(socialPosts.origin))).limit(5),
    db.select({ id: changeOrders.id, title: changeOrders.title, jobId: changeOrders.jobId }).from(changeOrders).where(and(eq(changeOrders.businessId, b.id), eq(changeOrders.status, "proposed"))).limit(10),
    db.select({
      fresh: sql<number>`count(*) filter (where ${prospects.listDay} = ${today} and ${prospects.status} = 'new')::int`,
      due: sql<number>`count(*) filter (where ${prospects.status} in ('follow_up','interested') and coalesce(${prospects.followUpOn}, '0000') <= ${today})::int`,
    }).from(prospects).where(eq(prospects.businessId, b.id)),
    db.select({ id: jobs.id, name: jobs.name, alert: jobs.weatherAlert }).from(jobs).where(and(eq(jobs.businessId, b.id), sql`${jobs.status} in ('scheduled','in_progress')`, isNotNull(jobs.weatherAlert), isNull(jobs.weatherAlertSeenAt))).limit(10),
  ]);

  const out: TodayItem[] = [];
  for (const l of leads) out.push({ key: `lead:${l.id}`, group: "reply", title: `${l.name} is waiting for a reply`, detail: `${l.title ?? "New request"} · ${waitText(l.minutes)}`, href: `${base}/leads/${l.id}`, action: "Reply", urgent: true });
  for (const c of waiting) out.push({ key: `conv:${c.id}`, group: "reply", title: `Message from ${c.name}`, detail: `"${String(c.body ?? "").slice(0, 90)}" · ${waitText(c.minutes)}`, href: `${base}/inbox?c=${c.id}`, action: "Reply" });
  for (const q of draftQuotes) out.push({ key: `quote:${q.id}`, group: "approve", title: `Quote to check: ${q.title} (${q.name})`, detail: `${q.number} · ${moneyExact(q.total)}`, href: `${base}/go/quote/${q.id}`, action: "Approve and send" });
  for (const q of approvedQuotes) out.push({ key: `quote:${q.id}`, group: "approve", title: `Approved, not sent yet: ${q.title} (${q.name})`, detail: `${q.number} · ${moneyExact(q.total)}`, href: `${base}/go/quote/${q.id}`, action: "Send" });
  for (const j of toPlan) out.push({ key: `job:${j.id}`, group: "schedule", title: `Plan ready to check: ${j.name}`, detail: "Approve the plan and send the schedule to the customer in one go.", href: `${base}/go/job/${j.id}`, action: "Approve and send" });
  for (const j of toSend) out.push({ key: `job:${j.id}`, group: "schedule", title: `Schedule not sent yet: ${j.name}`, href: `${base}/go/job/${j.id}`, action: "Send schedule" });
  for (const j of changeAsked) out.push({ key: `chg:${j.id}`, group: "schedule", title: `Customer asked to change the dates: ${j.name}`, detail: j.reply ? `"${j.reply.slice(0, 90)}"` : undefined, href: `${base}/jobs/${j.id}#customer-schedule`, action: "Reschedule", urgent: true });
  for (const w of weather) out.push({ key: `rain:${w.id}`, group: "watch", title: `Weather warning: ${w.name}`, detail: w.alert ?? undefined, href: `${base}/jobs/${w.id}#weather`, action: "Check", urgent: true });
  for (const c of cos) out.push({ key: `co:${c.id}`, group: "approve", title: `Change order proposed: ${c.title}`, href: `${base}/jobs/${c.jobId}#change-orders`, action: "Review" });
  for (const i of overdue) out.push({ key: `inv:${i.id}`, group: "money", title: `Overdue: ${i.number} (${i.name})`, detail: `${moneyExact(i.amount - i.paid)} · due ${i.dueAt}`, href: `${base}/invoices?view=overdue`, action: "Remind" });
  for (const p of posts) out.push({ key: `post:${p.id}`, group: "approve", title: "Post ready to approve", detail: p.caption.slice(0, 90), href: `${base}/go/post/${p.id}`, action: "Approve and publish" });
  const pc = prospectCounts[0];
  if (pc?.fresh) out.push({ key: "prospects", group: "sell", title: `${pc.fresh} prospect${pc.fresh === 1 ? "" : "s"} to call or email today`, href: `${base}/social/prospects?view=call`, action: "Start calling" });
  if (pc?.due) out.push({ key: "followups", group: "sell", title: `${pc.due} prospect follow-up${pc.due === 1 ? "" : "s"} due`, href: `${base}/social/prospects?view=follow_up`, action: "Follow up" });
  return out;
}
