import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { setLeadStage } from "@/app/actions";
import { Badge } from "@/components/Badge";
import { fmtDate, fmtDateTime, label, money, moneyExact } from "@/lib/format";
import { createQuote } from "@/app/quote-actions";
import { can, requireBusinessPage } from "@/lib/session";
import { transcript } from "@/lib/assistant";
import { Transcript } from "@/components/Transcript";
import { ContactActions } from "@/components/ContactActions";
import { prettyPhone } from "@/lib/twilio";
import { ActionForm } from "@/components/ActionForm";
import { replyToContact } from "@/app/messages-actions";

const { leads, contacts, users, jobs } = schema;

const INTAKE_LABELS: [keyof NonNullable<typeof leads.$inferSelect.intake>, string][] = [
  ["timeline", "When to start"],
  ["startDate", "Ideal start date"],
  ["budgetRange", "Budget"],
  ["propertyType", "Property type"],
  ["homeowner", "Owns the property"],
  ["zip", "Postal / ZIP code"],
  ["contactMethod", "Best way to reach"],
  ["bestTime", "Best time"],
  ["preferredDate", "Preferred site visit"],
  ["heardAbout", "Heard about us"],
  ["marketingConsent", "OK to send offers (CASL)"],
];

export default async function LeadDetail({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const { business: b, user } = await requireBusinessPage(slug);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [row] = await db
    .select({ lead: leads, contact: contacts, addedBy: users.name })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .leftJoin(users, eq(users.id, leads.createdById))
    .where(and(eq(leads.id, id), eq(leads.businessId, b.id)));
  if (!row) notFound();
  const { lead, contact: c, addedBy } = row;
  const canQuote = can(user, "view_financials");
  const leadQuotes = canQuote ? await db.select().from(schema.quotes).where(eq(schema.quotes.leadId, lead.id)).orderBy(desc(schema.quotes.createdAt)) : [];
  const [job] = await db.select({ id: jobs.id, name: jobs.name, status: jobs.status }).from(jobs).where(eq(jobs.leadId, lead.id));
  const others = await db.select({ id: leads.id, title: leads.title, number: leads.number, stage: leads.stage, createdAt: leads.createdAt }).from(leads).where(and(eq(leads.contactId, c.id), eq(leads.businessId, b.id)));
  const [chat] = await db
    .select()
    .from(schema.chatConversations)
    .where(and(eq(schema.chatConversations.leadId, lead.id), eq(schema.chatConversations.businessId, b.id), eq(schema.chatConversations.channel, "web")));
  const [inbox, callLog, threads] = await Promise.all([
    db.select().from(schema.inboxMessages).where(and(eq(schema.inboxMessages.contactId, c.id), eq(schema.inboxMessages.businessId, b.id))).orderBy(desc(schema.inboxMessages.createdAt)).limit(40),
    db.select().from(schema.calls).where(and(eq(schema.calls.contactId, c.id), eq(schema.calls.businessId, b.id))).orderBy(desc(schema.calls.createdAt)).limit(10),
    db.select({ id: schema.chatConversations.id, channel: schema.chatConversations.channel, updatedAt: schema.chatConversations.updatedAt, leadId: schema.chatConversations.leadId }).from(schema.chatConversations).where(and(eq(schema.chatConversations.contactId, c.id), eq(schema.chatConversations.businessId, b.id), sql`${schema.chatConversations.channel} <> 'web'`)).orderBy(desc(schema.chatConversations.updatedAt)),
  ]);
  // Reply options from this business: the conversations we already have with them, or start a text/email.
  const CH: Record<string, string> = { sms: "Text", whatsapp: "WhatsApp", messenger: "Facebook", instagram: "Instagram", email: "Email" };
  const replyOptions: [string, string][] = [];
  for (const ch of ["sms", "whatsapp", "messenger", "instagram", "email"]) {
    const cv = threads.find((t) => t.channel === ch);
    if (cv) replyOptions.push([`conv:${b.slug}:${cv.id}`, CH[ch]]);
    else if (ch === "sms" && c.phone) replyOptions.push([`sms:${b.slug}:${c.id}`, "Text"]);
    else if (ch === "email" && c.email) replyOptions.push([`email:${b.slug}:${c.id}`, "Email"]);
  }
  const lastIn = inbox.find((m) => m.direction === "in");
  const preferredReply = lastIn ? replyOptions.find(([v]) => v.endsWith(`:${lastIn.conversationId}`))?.[0] : undefined;
  const sentQuote = leadQuotes.find((q) => q.status === "sent");
  // Only this job's conversation: messages filed under this lead (or its job), plus untagged texts, emails and
  // calls when this is the person's current open request with this business (the same rule as Messages).
  const convLeadOf = new Map(threads.map((t) => [t.id, t.leadId]));
  const openOthers = others.filter((o) => o.stage !== "won" && o.stage !== "lost").sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime());
  const isDefault = (openOthers[0] ?? others.sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())[0])?.id === lead.id;
  const otherIds = new Set(others.map((o) => o.id).filter((id) => id !== lead.id));
  const aboutThis = (leadId: string | null | undefined) => (leadId ? leadId === lead.id || (!otherIds.has(leadId) && isDefault) : isDefault);
  const history = [
    ...inbox.filter((m) => aboutThis(m.leadId ?? (m.conversationId ? convLeadOf.get(m.conversationId) : null))).map((m) => ({ at: m.createdAt, key: m.id, out: m.direction === "out", who: m.direction === "in" ? "Customer" : m.author === "assistant" ? "AI assistant" : m.author === "staff" ? "Team" : "Automatic", via: CH[m.channel] ?? m.channel, body: (m.subject && m.channel === "email" ? `${m.subject}\n` : "") + m.body, failed: m.status === "failed" })),
    ...callLog.filter(() => isDefault).map((k) => ({ at: k.createdAt, key: k.id, out: false, who: "Call", via: "Call", body: k.status === "answered" ? "Answered call" : k.status === "voicemail" ? `Voicemail${k.recordingSeconds ? ` (${k.recordingSeconds}s)` : ""}` : "Missed call", failed: false })),
  ].sort((x, y) => x.at.getTime() - y.at.getTime()).slice(-25);
  const a = lead.attribution;
  const intake = INTAKE_LABELS.filter(([k]) => lead.intake?.[k]);

  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href={`/b/${b.slug}/leads`} className="text-sm text-muted hover:text-ink">← Leads</Link>
          <h1 className="text-2xl font-semibold">{c.firstName} {c.lastName}</h1>
          <p className="text-sm text-muted">
            {lead.number && <span className="mr-1.5 rounded bg-panel px-1.5 font-mono text-xs font-semibold text-ink">{lead.number}</span>}{lead.title} · {fmtDateTime(lead.createdAt)} · {addedBy ? `added by ${addedBy}` : a ? "from the website" : "added manually"}
          </p>
        </div>
        <form action={setLeadStage.bind(null, b.slug, lead.id)} className="flex items-center gap-2">
          <Badge value={lead.stage} />
          <select name="stage" defaultValue={lead.stage} className="input w-auto">
            {schema.leadStage.enumValues.map((s) => <option key={s} value={s}>{label(s)}</option>)}
          </select>
          <button className="btn">Update</button>
        </form>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="card space-y-2 text-sm">
          <div className="flex items-center justify-between"><div className="card-title mb-0">Contact</div><Link className="text-xs text-accent hover:underline" href={`/b/${b.slug}/contacts/${c.id}`}>Full profile →</Link></div>
          <ContactActions slug={b.slug} contact={c} leadId={lead.id} businessName={b.name} yourPhones={(b.phoneSettings?.forwardTo ?? []).map(prettyPhone)} />
          {(c.address || c.city || c.zip) && <div className="text-muted">{[c.address, c.city, c.zip].filter(Boolean).join(", ")}</div>}
          {c.address && (
            <a className="text-xs text-accent hover:underline" target="_blank" rel="noreferrer"
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([c.address, c.city, c.zip].filter(Boolean).join(", "))}`}>Open in Google Maps ↗</a>
          )}
        </section>

        {canQuote && (
          <section className="card space-y-3 text-sm lg:col-span-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="card-title mb-0">Quotes</div>
              <form action={createQuote.bind(null, b.slug, lead.id)}><button className="btn">+ New quote</button></form>
            </div>
            {leadQuotes.length === 0 ? (
              <p className="text-muted">No quote yet. Build one from labour and materials; an owner or manager approves it before it goes to the customer.</p>
            ) : (
              <ul className="divide-y divide-line">
                {leadQuotes.map((q) => (
                  <li key={q.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <Link className="font-medium hover:underline" href={`/b/${b.slug}/quotes/${q.id}`}>{q.number} · {q.title}</Link>
                    <span className="flex items-center gap-3 text-xs text-muted">
                      <span>Cost {money(q.cost)} · profit <span className={q.price - q.cost < 0 ? "text-bad" : "text-good"}>{money(q.price - q.cost)}</span></span>
                      <span className="font-semibold text-ink">{moneyExact(q.total)}{q.taxAmount ? " incl. tax" : ""}</span>
                      <Badge value={q.status} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section className="card flex flex-col p-0 text-sm lg:col-span-3" id="messages">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-3">
            <div className="card-title mb-0">Messages about this job{job ? ` (${job.name})` : ""}</div>
            <Link className="text-xs text-accent hover:underline" href={`/messages?open=${c.id}`}>All messages with {c.firstName || "this contact"} →</Link>
          </div>
          <div className="max-h-80 space-y-2 overflow-y-auto bg-bg p-3">
            {history.length === 0 && <p className="text-center text-xs text-muted">No messages about this job yet.</p>}
            {history.map((h) => (
              <div key={h.key} className={`flex flex-col ${h.out ? "items-end" : "items-start"}`}>
                <div className={`max-w-[80%] whitespace-pre-wrap rounded-2xl px-3 py-1.5 ${h.out ? "bg-accent text-white" : h.who === "Call" ? "border border-dashed border-line bg-panel text-xs" : "border border-line bg-panel"}`}>{h.body}</div>
                <span className="mt-0.5 text-[11px] text-muted">{h.via} · {h.who} · {fmtDateTime(h.at)}{h.failed && <span className="text-bad"> · failed to send</span>}</span>
              </div>
            ))}
          </div>
          {replyOptions.length > 0 ? (
            <ActionForm action={replyToContact.bind(null, lead.id)} submit="Send" pendingText="Sending…" className="space-y-2 border-t border-line p-3" resetOnSuccess>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-muted">Send by</span>
                {replyOptions.map(([v, l], k) => (
                  <label key={v} className="flex items-center gap-1.5"><input type="radio" name="via" value={v} defaultChecked={preferredReply ? v === preferredReply : k === 0} />{l}</label>
                ))}
              </div>
              <textarea name="body" required rows={3} className="input" placeholder={sentQuote ? `e.g. Hi ${c.firstName || "there"}, just checking you got quote ${sentQuote.number}. Any questions?` : "Type a message…"} />
              <p className="text-xs text-muted">Sent from {b.name} and filed under this job, along with their replies. Replying yourself pauses the AI for that conversation.</p>
            </ActionForm>
          ) : (
            <p className="border-t border-line p-3 text-xs text-muted">Add a phone number or email to the contact to message them from Nucleus.</p>
          )}
        </section>

        <section className="card text-sm lg:col-span-2">
          <div className="card-title">Project</div>
          <div className="font-medium">{lead.number && <span className="mr-1.5 rounded bg-bg px-1.5 font-mono text-xs font-semibold">{lead.number}</span>}{lead.title}</div>
          {lead.notes ? <p className="mt-2 whitespace-pre-wrap">{lead.notes}</p> : <p className="mt-2 text-muted">No details given.</p>}
          {can(user, "view_financials") || lead.estimatedValue ? (
            <p className="mt-3 text-muted">Estimated value: <span className="text-ink">{money(lead.estimatedValue)}</span>{lead.intake?.budgetRange ? " (from the customer's budget range)" : ""}</p>
          ) : null}
          {job && <p className="mt-2">Job: <Link className="text-accent hover:underline" href={`/b/${b.slug}/jobs`}>{job.name}</Link> · {label(job.status)}</p>}
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card">
          <div className="card-title">Intake answers</div>
          {intake.length === 0 ? (
            <p className="text-sm text-muted">No intake answers. This lead came from a short form or was added manually.</p>
          ) : (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              {intake.map(([k, l]) => (
                <div key={k} className="contents">
                  <dt className="text-muted">{l}</dt>
                  <dd className="font-medium">{(k === "preferredDate" || k === "startDate") ? fmtDate(lead.intake![k]!) : lead.intake![k]}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        <section className="card">
          <div className="card-title">Where they came from</div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">Source</dt><dd className="font-medium">{label(lead.source)}</dd>
            {a?.utmCampaign && (<><dt className="text-muted">Campaign</dt><dd>{a.utmCampaign}</dd></>)}
            {(a?.utmSource || a?.utmMedium) && (<><dt className="text-muted">Ad tags</dt><dd>{[a.utmSource, a.utmMedium].filter(Boolean).join(" / ")}</dd></>)}
            {a?.channel && (<><dt className="text-muted">Form</dt><dd>{a.channel === "site" ? "Your website" : a.channel === "embed" ? "Embedded form" : a.channel === "hosted" ? "Quote link" : "API / other form"}{a.formName ? ` (${a.formName})` : ""}</dd></>)}
            {a?.page && (<><dt className="text-muted">Page</dt><dd className="break-all text-xs">{a.page}</dd></>)}
            {a?.referrer && (<><dt className="text-muted">Referrer</dt><dd className="break-all text-xs">{a.referrer}</dd></>)}
          </dl>
        </section>
      </div>

      {chat && (
        <section className="card">
          <div className="card-title">Website chat with the AI assistant</div>
          <Transcript lines={transcript(chat.messages)} />
        </section>
      )}

      {others.length > 1 && (
        <section className="card">
          <div className="card-title">Other requests from {c.firstName}</div>
          <ul className="divide-y divide-line text-sm">
            {others.filter((o) => o.id !== lead.id).map((o) => (
              <li key={o.id} className="flex items-center gap-3 py-2">
                <Link className="text-accent hover:underline" href={`/b/${b.slug}/leads/${o.id}`}>{o.number ? `${o.number} · ` : ""}{o.title}</Link>
                <Badge value={o.stage} /><span className="ml-auto text-xs text-muted">{fmtDate(o.createdAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
