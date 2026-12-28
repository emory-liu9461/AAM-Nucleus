import Link from "next/link";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { createLead, matchPastCustomers, setLeadStage } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { bulkLeads } from "@/app/bulk-actions";
import { OpenHash } from "@/components/OpenHash";
import { tidyJobNames } from "@/lib/names";
import { requireBusinessPage } from "@/lib/session";
import { messageFeed } from "@/lib/messages";
import { latestQuotes } from "@/lib/quotes";
import { can } from "@/lib/session";
import { fmtDate, label, money } from "@/lib/format";
import { Badge } from "@/components/Badge";
import { businessDuplicates, jobsToSplit } from "@/lib/lead-hints";

const { leads, contacts, users, leadStage, leadSource } = schema;
const OPEN = ["new", "contacted", "site_visit", "estimate_sent"] as const;

export default async function LeadsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ view?: string }> }) {
  const [{ slug }, { view = "open" }] = await Promise.all([params, searchParams]);
  const { business: b, user } = await requireBusinessPage(slug);
  await tidyJobNames(b.id);
  const filter =
    view === "won" ? sql`${leads.stage} = 'won'` : view === "lost" ? sql`${leads.stage} = 'lost'` : view === "all" ? sql`true` : sql`${leads.stage} not in ('won','lost')`;
  const rows = await db
    .select({ lead: leads, first: contacts.firstName, last: contacts.lastName, phone: contacts.phone, addedBy: users.name })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .leftJoin(users, eq(users.id, leads.createdById))
    .where(and(eq(leads.businessId, b.id), filter))
    .orderBy(desc(leads.createdAt))
    .limit(300);

  const dupOf = await businessDuplicates(b.id);
  // Customers saved only under their number (texted or called in), across all of this business.
  const [{ n: numberOnly }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(contacts)
    .where(and(eq(contacts.businessId, b.id), sql`(${contacts.firstName} ~ '[0-9]{3}' or ${contacts.firstName} !~ '[[:alpha:]]')`));

  // Open leads are split into "not replied yet" and "replied" (same rules as the Messages page).
  const waitingContacts = new Set((await messageFeed(user.id, [b])).filter((i) => i.unread && i.contactId).map((i) => i.contactId));
  const isOpen = (stage: string) => stage !== "won" && stage !== "lost";
  const groups: [string | null, typeof rows][] =
    view === "open"
      ? [
          ["Open · not replied yet", rows.filter((r) => waitingContacts.has(r.lead.contactId))],
          ["Open · replied", rows.filter((r) => !waitingContacts.has(r.lead.contactId))],
        ]
      : [[null, rows]];

  // Pipeline totals for open leads: a lead's latest quote (price before tax, cost), else its estimated value.
  const money_ = can(user, "view_financials");
  const openLeads = money_ ? await db.select({ id: leads.id, est: leads.estimatedValue }).from(leads).where(and(eq(leads.businessId, b.id), sql`${leads.stage} not in ('won','lost')`)) : [];
  const lq = money_ ? new Map((await latestQuotes(b.id)).map((q) => [q.leadId, q])) : new Map();
  const pipe = { revenue: 0, tax: 0, cost: 0, quotedRevenue: 0, quoted: 0, estimated: 0, toApprove: 0, sent: 0, sentValue: 0 };
  for (const l of openLeads) {
    const q = lq.get(l.id);
    if (q && q.status !== "accepted") {
      pipe.revenue += q.price; pipe.tax += q.total - q.price; pipe.cost += q.cost; pipe.quotedRevenue += q.price; pipe.quoted++;
      if (q.status === "draft") pipe.toApprove++;
      if (q.status === "sent") { pipe.sent++; pipe.sentValue += q.total; }
    } else if (l.est) { pipe.revenue += l.est; pipe.estimated++; }
  }

  // Quotes waiting for a manager (drafted by Nucleus or by the team), shown up front.
  const toApprove = money_ ? (await db.select({ leadId: leads.id, title: leads.title }).from(leads).where(and(eq(leads.businessId, b.id), sql`${leads.stage} not in ('won','lost')`))).map((l) => ({ ...l, q: lq.get(l.leadId) })).filter((l) => l.q?.status === "draft") : [];

  const stageTotals = await db
    .select({ stage: leads.stage, c: sql<number>`count(*)`, v: sql<number>`coalesce(sum(${leads.estimatedValue}),0)` })
    .from(leads)
    .where(and(eq(leads.businessId, b.id), sql`${leads.stage} not in ('won','lost')`))
    .groupBy(leads.stage);

  return (
    <div className="space-y-5">
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {OPEN.map((s) => {
          const t = stageTotals.find((x) => x.stage === s);
          return (
            <div key={s} className="card">
              <Badge value={s} />
              <div className="mt-2 text-xl font-semibold">{money(Number(t?.v ?? 0))}</div>
              <div className="text-xs text-muted">{Number(t?.c ?? 0)} leads</div>
            </div>
          );
        })}
      </section>

      {toApprove.length > 0 && (
        <section className="card space-y-2 border-accent/40 bg-accent/5" data-quotes-to-approve>
          <div className="card-title mb-0">🧾 {toApprove.length} quote{toApprove.length === 1 ? "" : "s"} ready to approve</div>
          <ul className="space-y-1 text-sm">
            {toApprove.slice(0, 6).map((l) => (
              <li key={l.q!.id}><Link className="font-medium text-accent hover:underline" href={`/b/${b.slug}/quotes/${l.q!.id}`}>{l.q!.number} · {l.title} · {money(l.q!.total)}</Link>{l.q!.auto && <span className="ml-2 text-xs text-muted">drafted automatically</span>}</li>
            ))}
          </ul>
          <p className="text-xs text-muted">Check the prices and scope, approve, then send. Nothing goes to the customer until then.</p>
        </section>
      )}

      {money_ && (
        <details data-lead-money>
          <summary className="cursor-pointer text-sm font-medium text-accent">Pipeline money: revenue, cost, profit, quotes waiting</summary>
        <section className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
          <div className="card"><div className="text-xs text-muted">Potential revenue (open leads)</div><div className="mt-1 text-xl font-semibold">{money(pipe.revenue)}</div><div className="text-xs text-muted">{pipe.tax ? `${money(pipe.revenue + pipe.tax)} incl. tax · ` : ""}{pipe.quoted} quoted, {pipe.estimated} estimated</div></div>
          <div className="card"><div className="text-xs text-muted">Estimated cost</div><div className="mt-1 text-xl font-semibold">{money(pipe.cost)}</div><div className="text-xs text-muted">from quotes (labour, materials, other)</div></div>
          <div className="card"><div className="text-xs text-muted">Potential profit</div><div className={`mt-1 text-xl font-semibold ${pipe.quotedRevenue - pipe.cost < 0 ? "text-bad" : "text-good"}`}>{money(pipe.quotedRevenue - pipe.cost)}</div><div className="text-xs text-muted">{pipe.quotedRevenue ? `${Math.round(((pipe.quotedRevenue - pipe.cost) / pipe.quotedRevenue) * 100)}% margin on quoted leads` : "on quoted leads"}</div></div>
          <div className="card"><div className="text-xs text-muted">Quotes waiting</div><div className="mt-1 text-xl font-semibold">{pipe.toApprove} to approve · {pipe.sent} sent</div><div className="text-xs text-muted">{pipe.sentValue ? `${money(pipe.sentValue)} out with customers` : "nothing out with customers"}</div></div>
        </section>
        </details>
      )}


      {numberOnly > 0 && (
        <section className="card flex flex-wrap items-center justify-between gap-3 border-amber-400/50 bg-amber-500/5">
          <div className="text-sm">
            <div className="font-semibold">{numberOnly} customer{numberOnly === 1 ? " is" : "s are"} saved under just a phone number</div>
            <div className="text-muted">Match them to past customers with the same number or email, so they&apos;re greeted by name.</div>
          </div>
          <ActionForm action={matchPastCustomers.bind(null, b.slug)} submit="Match to past customers" pendingText="Matching…" className="flex items-center gap-2">{null}</ActionForm>
        </section>
      )}

      <OpenHash />
      <details className="card" id="new">
        <summary className="cursor-pointer text-sm font-semibold">+ New lead</summary>
        <form action={createLead.bind(null, b.slug)} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="field">First name<input className="input" name="firstName" required /></label>
          <label className="field">Last name<input className="input" name="lastName" /></label>
          <label className="field">Phone<input className="input" name="phone" type="tel" /></label>
          <label className="field">Email<input className="input" name="email" type="email" /></label>
          <label className="field">Address<input className="input" name="address" /></label>
          <label className="field">City<input className="input" name="city" /></label>
          <label className="field">Project<input className="input" name="title" placeholder="e.g. Roof replacement" required /></label>
          <label className="field">Est. value ($)<input className="input" name="estimatedValue" inputMode="decimal" placeholder="15000" /></label>
          <label className="field">Source
            <select className="input" name="source" defaultValue="website">
              {leadSource.enumValues.map((s) => <option key={s} value={s}>{label(s)}</option>)}
            </select>
          </label>
          <label className="field sm:col-span-2 lg:col-span-3">Notes<input className="input" name="notes" /></label>
          <div className="flex items-end"><button className="btn w-full">Save lead</button></div>
        </form>
      </details>

      <div className="flex gap-1 text-sm">
        {["open", "won", "lost", "all"].map((v) => (
          <a key={v} href={`?view=${v}`} className={`rounded-lg px-3 py-1 ${view === v ? "bg-panel font-semibold border border-line" : "text-muted"}`}>
            {label(v)}
          </a>
        ))}
      </div>

      <ActionForm action={bulkLeads.bind(null, b.slug)} id="bulk-leads" submit="Apply to ticked leads" pendingText="Working…" className="card flex flex-wrap items-end gap-2 text-sm" buttonClassName="btn-ghost text-xs" data-bulk-leads>
        <label className="field">With the ticked leads
          <select name="op" className="input py-1 text-xs" defaultValue="follow_up">
            <option value="follow_up">Send a follow-up</option>
            <option value="stage:contacted">Mark contacted</option>
            <option value="stage:lost">Mark lost</option>
            <option value="stage:new">Back to new</option>
          </select>
        </label>
        <label className="field min-w-64 flex-1">Follow-up message (<code>{"{first}"}</code> = their first name)
          <input className="input py-1 text-xs" name="message" defaultValue={`Hi {first}, just checking in on your request with ${b.name}. Any questions, or a good time to talk?`} />
        </label>
      </ActionForm>

      <section className="card overflow-x-auto p-0">
        <table className="tbl">
          <thead>
            <tr><th className="w-6"><span className="sr-only">Pick</span></th><th>Customer</th><th>Project</th><th>Source</th><th className="text-right">Value</th><th>Created</th><th>Stage</th></tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-muted">No leads here.</td></tr>}
            {groups.map(([title, list]) => [
              title && (
                <tr key={title}>
                  <td colSpan={7} className={`bg-bg text-xs font-semibold uppercase tracking-wide ${title.includes("not") && list.length ? "text-accent" : "text-muted"}`}>
                    {title} · {list.length}{title.includes("not") && list.length ? " (texts, emails, forms or calls waiting for your reply)" : ""}
                  </td>
                </tr>
              ),
              ...list.map(({ lead, first, last, phone, addedBy }) => (
              <tr key={lead.id}>
                <td><input type="checkbox" name="ids" value={lead.id} form="bulk-leads" aria-label="Pick this lead" data-bulk-pick /></td>
                <td><Link href={`/b/${b.slug}/leads/${lead.id}`} className="font-medium hover:text-accent hover:underline">{isOpen(lead.stage) && waitingContacts.has(lead.contactId) && <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-accent align-middle" title="Not replied yet" />}{first} {last}</Link>{lead.isTest && <span className="ml-1.5 rounded bg-warn/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-warn" title="Test customer: left out of your numbers" data-test-chip>Test</span>}{lead.reopenedAt && isOpen(lead.stage) && <span className="ml-1.5 rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-accent" title={`Brought back ${fmtDate(lead.reopenedAt)}`}>Reopened</span>}{lead.intake?.frequency && lead.intake.frequency !== "One time" && <span className="ml-1.5 rounded bg-good/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-good" title="Asked for recurring service on the website form" data-frequency-chip>🔁 {lead.intake.frequency}</span>}{dupOf.has(lead.id) && <Link href={`/b/${b.slug}/leads/${lead.id}`} className="ml-1.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-600 dark:text-amber-400" title={`Same customer as ${dupOf.get(lead.id)!.map((d) => d.number ?? d.title).join(", ")}: merge if it's the same job`} data-dup-chip>Possible duplicate</Link>}{jobsToSplit(lead) && <Link href={`/b/${b.slug}/leads/${lead.id}`} className="ml-1.5 rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-accent" title={jobsToSplit(lead)!.join(" · ")} data-split-chip>{jobsToSplit(lead)!.length} jobs?</Link>}<div className="text-xs text-muted">{phone}</div></td>
                <td>
                  {lead.number && <span className="mr-1.5 rounded bg-bg px-1.5 font-mono text-xs font-semibold">{lead.number}</span>}{lead.title}
                  {lead.notes && <div className="max-w-xs truncate text-xs text-muted" title={lead.notes}>{lead.notes}</div>}
                </td>
                <td className="text-muted">
                  {label(lead.source)}
                  {lead.attribution && (
                    <div className="text-xs" title={lead.attribution.page ?? ""}>
                      {[lead.attribution.utmMedium, lead.attribution.utmCampaign].filter(Boolean).join(" · ") || "Website form"}
                    </div>
                  )}
                </td>
                <td className="text-right">{money(lead.estimatedValue)}</td>
                <td className="text-muted" title={addedBy ? `Added by ${addedBy}` : lead.attribution ? "From the website form" : undefined}>{fmtDate(lead.createdAt)}</td>
                <td>
                  <form action={setLeadStage.bind(null, b.slug, lead.id)} className="flex items-center gap-1">
                    <select name="stage" defaultValue={lead.stage} className="input w-auto py-1 text-xs">
                      {leadStage.enumValues.map((s) => <option key={s} value={s}>{label(s)}</option>)}
                    </select>
                    <button className="btn-ghost py-1 text-xs">Set</button>
                  </form>
                </td>
              </tr>
            )),
            ])}
          </tbody>
        </table>
      </section>
      <p className="text-xs text-muted">Marking a lead <strong>Won</strong> automatically creates a job with the lead&apos;s value as the contract amount.</p>
    </div>
  );
}
