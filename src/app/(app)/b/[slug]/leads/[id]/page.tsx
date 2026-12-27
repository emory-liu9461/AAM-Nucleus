import Link from "next/link";
import { setLeadTest } from "@/app/test-actions";
import { QuoteMedia } from "@/components/QuoteMedia";
import { mediaList } from "@/lib/lead-media";
import { setReferredBy } from "@/app/referral-actions";
import { referralSettings, rewardFor, rewardText } from "@/lib/referrals";
import { QuoteJobLink } from "@/components/QuoteJobLink";
import { notFound } from "next/navigation";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { setLeadStage } from "@/app/actions";
import { Badge } from "@/components/Badge";
import { jobsForQuotes } from "@/lib/quotes";
import { fmtDate, fmtDateTime, label, money, moneyExact } from "@/lib/format";
import { createQuote, fixQuoteJob } from "@/app/quote-actions";
import { can, isCrew, requireBusinessPage } from "@/lib/session";
import { transcript } from "@/lib/assistant";
import { Transcript } from "@/components/Transcript";
import { ContactActions } from "@/components/ContactActions";
import { appBase, prettyPhone } from "@/lib/twilio";
import { headers } from "next/headers";
import { CopyField } from "@/components/CopyField";
import { ActionForm } from "@/components/ActionForm";
import { replyToContact } from "@/app/messages-actions";
import { bookSiteVisit, setVisitTeam } from "@/app/staff-actions";
import { crewFor } from "@/lib/staff";
import { AiPreviews } from "@/components/AiPreviews";
import { ChangeOrders } from "@/components/ChangeOrders";
import { canSendChangeOrders, changeOrdersForJob, revisedTotal } from "@/lib/change-orders";
import { visualsFor } from "@/lib/visuals";
import { businessTz, whenLabel, localDay } from "@/lib/calendar";
import { fullName, isPlaceholderTitle, needsName, realName } from "@/lib/names";
import { pastMatches, searchCustomers } from "@/lib/contact-match";
import { fillInBasics, linkToCustomer } from "@/app/actions";
import { JobWalkBox } from "@/components/JobWalkBox";
import { JobScopeBox } from "@/components/JobScopeBox";
import { canQuote as scopeQuotable, mainMeasure, walkthrough } from "@/lib/job-scope";
import { slotLabel } from "@/lib/walk-offer";
import { cancelWalkOffer, offerWalkTimes, readIntakeNow } from "@/app/walk-actions";
import { customerDraft } from "@/lib/intake-scope";
import { aiProvider } from "@/lib/ai-provider";
import { walkStatus } from "@/lib/job-walk";
import { ContactCheckNote } from "@/components/ContactCheckNote";
import { confirmContact, resendContactCheck } from "@/app/contact-check-actions";
import { DUP_DAYS, duplicatesAmong, jobsToSplit } from "@/lib/lead-hints";
import { addRequestForCustomer, mergeIntoThis, notDuplicate, oneJob, removeNotCustomer, splitIntoJobs } from "@/app/lead-hint-actions";

const { leads, contacts, users, jobs } = schema;

const INTAKE_LABELS: [keyof NonNullable<typeof leads.$inferSelect.intake>, string][] = [
  ["timeline", "When to start"],
  ["startDate", "Ideal start date"],
  ["frequency", "How often"],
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

export default async function LeadDetail({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<{ find?: string }> }) {
  const { slug, id } = await params;
  const { find = "" } = await searchParams;
  const { business: b, user, businesses: myBusinesses } = await requireBusinessPage(slug);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [row] = await db
    .select({ lead: leads, contact: contacts, addedBy: users.name })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .leftJoin(users, eq(users.id, leads.createdById))
    .where(and(eq(leads.id, id), eq(leads.businessId, b.id)));
  if (!row) notFound();
  const { lead, contact: c, addedBy } = row;
  // Number-only? Look for the past customer behind it: same number or email, here or in your other businesses.
  const lookIn = user.role === "owner" ? await db.select({ id: schema.businesses.id, name: schema.businesses.name, slug: schema.businesses.slug }).from(schema.businesses) : myBusinesses;
  const matches = needsName(c) ? await pastMatches(c, lookIn) : [];
  const found = needsName(c) && find ? await searchCustomers(b.id, find, c.id) : [];
  const pastIds = [...matches.map((m) => m.contact.id), ...found.map((f) => f.id)];
  const pastLeads = pastIds.length ? await db.select({ contactId: leads.contactId, title: leads.title, createdAt: leads.createdAt }).from(leads).where(inArray(leads.contactId, pastIds)).orderBy(desc(leads.createdAt)) : [];
  const pastHistory = (id: string) => {
    const l = pastLeads.filter((x) => x.contactId === id);
    return l.length ? `${l.length} past request${l.length === 1 ? "" : "s"}, last: ${l[0].title} (${fmtDate(l[0].createdAt)})` : "no past requests";
  };
  const canQuote = can(user, "view_financials");
  const leadQuotes = canQuote ? await db.select().from(schema.quotes).where(eq(schema.quotes.leadId, lead.id)).orderBy(desc(schema.quotes.createdAt)) : [];
  const [quoteJobs, [job]] = await Promise.all([
    jobsForQuotes(b, leadQuotes),
    db.select({ id: jobs.id, name: jobs.name, status: jobs.status, closeout: jobs.closeout }).from(jobs).where(and(eq(jobs.leadId, lead.id), eq(jobs.businessId, b.id))).orderBy(desc(jobs.createdAt)).limit(1),
  ]);
  // Who referred this request, the reward it earned them, and the customers to pick from.
  const [[referrer], [reward], customers] = await Promise.all([
    lead.referredById ? db.select().from(contacts).where(eq(contacts.id, lead.referredById)) : Promise.resolve([]),
    db.select().from(schema.referralRewards).where(eq(schema.referralRewards.leadId, lead.id)),
    db.select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName, phone: contacts.phone, email: contacts.email }).from(contacts).where(eq(contacts.businessId, b.id)).orderBy(asc(contacts.firstName), asc(contacts.lastName)).limit(1000),
  ]);
  const referralsOn = referralSettings(b).enabled;
  const others = await db.select({ id: leads.id, contactId: leads.contactId, title: leads.title, number: leads.number, stage: leads.stage, createdAt: leads.createdAt, hints: leads.hints }).from(leads).where(and(eq(leads.contactId, c.id), eq(leads.businessId, b.id)));
  // Suggestions: another open request of theirs that may be this same job, or several jobs in this one.
  const dups = duplicatesAmong(others).get(lead.id) ?? [];
  const splitJobs = jobsToSplit(lead);
  // Site visits (and job work) with who's going, and the crew to pick from.
  const visits = await db
    .select()
    .from(schema.scheduleEvents)
    .where(and(eq(schema.scheduleEvents.businessId, b.id), job ? sql`(${schema.scheduleEvents.leadId} = ${lead.id} or ${schema.scheduleEvents.jobId} = ${job.id})` : eq(schema.scheduleEvents.leadId, lead.id)))
    .orderBy(schema.scheduleEvents.startsAt);
  const visitCrew = await crewFor(visits.map((v) => v.id));
  const staff = await db
    .select({ id: schema.staffMembers.id, name: schema.staffMembers.name, title: schema.staffMembers.title, company: schema.workProviders.company })
    .from(schema.staffMembers)
    .leftJoin(schema.workProviders, eq(schema.workProviders.id, schema.staffMembers.providerId))
    .where(and(eq(schema.staffMembers.businessId, b.id), eq(schema.staffMembers.active, true)))
    .orderBy(schema.staffMembers.name);
  const who = (m: (typeof staff)[number]) => (m.company ? `${m.name} (third party: ${m.company})` : m.name);
  const tz = businessTz(b);
  const walk = await walkStatus(lead.id, tz);
  // The path from request to quote: 1 walkthrough (optional), 2 work scope defined, 3 quote. Quoting waits only
  // for the scope: defined on a walkthrough, from what the customer sent, or from a standard job's answers.
  const offer = lead.walkOffer;
  const base = appBase(await headers());
  const booked = visits.some((v) => v.type === "site_visit") || Boolean(offer?.picked) || walk.state === "done" || walk.state === "skipped";
  const described = scopeQuotable(lead.scope);
  const standard = described && !lead.scope?.ready;
  const template = walkthrough(b);
  const quoted = leadQuotes.length > 0;
  const steps: [string, string, boolean, string][] = [
    ["Walkthrough (optional)", described && !booked ? "Not needed: scope defined without one" : offer?.picked ? "Customer picked a time" : offer && !booked ? (offer.noneWork ? "Customer needs other times" : "Times sent, waiting for the customer") : booked ? "On the schedule" : "Book one, or skip it and describe the job", booked || described, "#site-visit"],
    ["Work scope defined", standard ? "From the customer's answers" : described ? `${lead.scope!.byName}` : lead.scope ? "In progress: tick ready when complete" : "On a walkthrough or from what they sent", described, "#describe"],
    ["Quote", quoted ? `${leadQuotes.length} quote${leadQuotes.length === 1 ? "" : "s"}` : "Start from the description", quoted, "#quotes"],
  ];
  const current = steps.findIndex((x) => !x[2]);
  const nextDays = [1, 2, 3, 4, 5, 6, 7].map((n) => new Date(Date.now() + n * 864e5)).filter((d) => ![0, 6].includes(new Date(`${localDay(d, tz)}T12:00:00Z`).getUTCDay())).slice(0, 3).map((d) => localDay(d, tz));
  const visuals = await visualsFor({ leadId: lead.id, jobId: job?.id });
  const media = await mediaList(lead.id);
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
  // Accepted but no live job (made before every accept got a job, or cancelled since).
  const strandedQuote = leadQuotes.find((q) => q.status === "accepted" && !q.revisesJob && (!job || (job.status === "cancelled" && !job.closeout)));
  // Only this job's conversation: messages filed under this lead (or its job), plus untagged texts, emails and
  // calls when this is the person's current open request with this business (the same rule as Messages).
  const convLeadOf = new Map(threads.map((t) => [t.id, t.leadId]));
  const openOthers = others.filter((o) => o.stage !== "won" && o.stage !== "lost").sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime());
  const isDefault = (openOthers[0] ?? others.sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())[0])?.id === lead.id;
  const otherIds = new Set(others.map((o) => o.id).filter((id) => id !== lead.id));
  const aboutThis = (leadId: string | null | undefined) => (leadId ? leadId === lead.id || (!otherIds.has(leadId) && isDefault) : isDefault);
  const history = [
    ...inbox.filter((m) => aboutThis(m.leadId ?? (m.conversationId ? convLeadOf.get(m.conversationId) : null))).map((m) => ({ at: m.createdAt, key: m.id, out: m.direction === "out", who: m.direction === "in" ? "Customer" : m.author === "assistant" ? "AI assistant" : m.author === "staff" ? "Team" : "Automatic", via: CH[m.channel] ?? m.channel, body: (m.subject && m.channel === "email" ? `${m.subject}\n` : "") + m.body, failed: m.status === "failed" })),
    ...callLog.filter(() => isDefault).map((k) => ({ at: k.createdAt, key: k.id, out: false, who: "Call", via: "Call", body: k.status === "answered" ? "Answered call" : k.status === "voicemail" ? `Voicemail${k.recordingSeconds ? ` (${k.recordingSeconds}s)` : ""}${k.transcript ? `: “${k.transcript}”` : ""}` : "Missed call", failed: false })),
  ].sort((x, y) => x.at.getTime() - y.at.getTime()).slice(-25);
  const a = lead.attribution;
  const intake = INTAKE_LABELS.filter(([k]) => lead.intake?.[k]);

  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href={`/b/${b.slug}/leads`} className="text-sm text-muted hover:text-ink">← Leads</Link>
          <h1 className="text-2xl font-semibold">{fullName(c) || c.firstName} {fullName(c) ? "" : <span className="text-base font-normal text-muted">(no name yet)</span>}{lead.isTest && <span className="ml-2 rounded bg-warn/15 px-1.5 py-0.5 align-middle text-xs font-semibold uppercase text-warn" data-test-chip>Test customer</span>}</h1>
          <p className="text-sm text-muted">
            {lead.number && <span className="mr-1.5 rounded bg-panel px-1.5 font-mono text-xs font-semibold text-ink">{lead.number}</span>}{lead.title} · {fmtDateTime(lead.createdAt)} · {addedBy ? `added by ${addedBy}` : a ? "from the website" : "added manually"}
          </p>
          <form action={setLeadTest.bind(null, b.slug, lead.id, !lead.isTest)} className="mt-1">
            <button className="text-xs text-muted hover:text-ink" title={lead.isTest ? "Count this request in your numbers again" : "Leave this request out of your numbers, e.g. one you sent through your own website"} data-toggle-test>{lead.isTest ? "✓ Test customer · mark as real" : "Mark as a test customer"}</button>
          </form>
        </div>
        <form action={setLeadStage.bind(null, b.slug, lead.id)} className="flex items-center gap-2">
          <Badge value={lead.stage} />
          <select name="stage" defaultValue={lead.stage} className="input w-auto">
            {schema.leadStage.enumValues.map((s) => <option key={s} value={s}>{label(s)}</option>)}
          </select>
          <button className="btn">Update</button>
        </form>
      </div>
      <ContactCheckNote check={lead.contactCheck} confirm={confirmContact.bind(null, b.slug, lead.id, false)} resend={resendContactCheck.bind(null, b.slug, lead.id)} />
      {dups.map((d) => (
        <section key={d.id} className="card border-amber-400/50 bg-amber-500/5" data-possible-duplicate>
          <div className="card-title">Possible duplicate</div>
          <p className="mb-3 text-sm text-muted">
            {c.firstName} has another open request from {fmtDate(d.createdAt)}:{" "}
            <Link className="text-accent hover:underline" href={`/b/${b.slug}/leads/${d.id}`}>{d.number ? `${d.number} · ` : ""}{d.title}</Link> (<span>{label(d.stage)}</span>).
            Requests from the same customer within {DUP_DAYS} days are often the same job, sent twice (a form and then a text, say).
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <ActionForm action={mergeIntoThis.bind(null, b.slug, lead.id, d.id)} submit={`Same job: merge ${d.number ?? "it"} into this one`} pendingText="Merging…">{null}</ActionForm>
            <form action={notDuplicate.bind(null, b.slug, lead.id, d.id)}><button className="btn-ghost">Different jobs</button></form>
          </div>
          <p className="mt-2 text-xs text-muted">Merging moves its quotes, site visits, messages, photos and notes here, then removes {d.number ?? "it"} (it isn&apos;t counted as lost). To keep {d.number ?? "the other one"} instead, open it and merge from there.</p>
        </section>
      ))}
      {splitJobs && (
        <section className="card border-accent/40 bg-accent/5" data-split-jobs>
          <div className="card-title">Looks like {splitJobs.length} separate jobs</div>
          <p className="mb-3 text-sm text-muted">From {c.firstName}&apos;s messages, the AI thinks this request covers more than one job. Separate requests get their own quote, walkthrough and job. Edit the names if needed.</p>
          <ActionForm action={splitIntoJobs.bind(null, b.slug, lead.id)} submit={`Split into ${splitJobs.length} requests`} pendingText="Splitting…" className="space-y-2">
            {splitJobs.map((j, i) => (
              <label key={i} className="field">{i === 0 ? `This request (${lead.number ?? "kept"})` : `New request ${i}`}
                <input className="input max-w-md" name="job" defaultValue={j} maxLength={200} />
              </label>
            ))}
          </ActionForm>
          <form action={oneJob.bind(null, b.slug, lead.id)} className="mt-2"><button className="btn-ghost text-sm">It&apos;s one job</button></form>
          <p className="mt-2 text-xs text-muted">Messages, quotes and visits stay on this request; the new ones start fresh for the same customer.</p>
        </section>
      )}
      {(needsName(c) || isPlaceholderTitle(lead.title)) && (
        <section className="card border-amber-400/50 bg-amber-500/5">
          <div className="card-title">Who is this?</div>
          <p className="mb-3 text-sm text-muted">
            {needsName(c) ? "We only have their number. " : ""}{isPlaceholderTitle(lead.title) ? `The request is just called "${lead.title}". ` : ""}
            Fill this in so quotes and texts say &ldquo;Hi Sarah, here&apos;s your quote for Kitchen repaint&rdquo; instead of their number.
          </p>
          {needsName(c) && (
            <div className="mb-4 space-y-2">
              {matches.length > 0 && <div className="text-sm font-semibold">Is this a past customer?</div>}
              {matches.map((m) => (
                <form key={m.contact.id} action={linkToCustomer.bind(null, b.slug, lead.id)} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-panel px-3 py-2 text-sm">
                  <input type="hidden" name="contactId" value={m.contact.id} />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">{fullName(m.contact)}{m.business.id !== b.id && <span className="ml-2 text-xs font-normal text-muted">at {m.business.name}</span>}</div>
                    <div className="text-xs text-muted">{m.why} · {[m.contact.phone, m.contact.email].filter(Boolean).join(" · ")} · {pastHistory(m.contact.id)}</div>
                  </div>
                  <button className="btn">{m.business.id === b.id ? `Yes, this is ${realName(m.contact.firstName)}` : `Use ${realName(m.contact.firstName)}'s name`}</button>
                </form>
              ))}
              <form className="flex flex-wrap items-end gap-2" method="get">
                <label className="field">{matches.length ? "Someone else? Find a past customer" : "Find them among past customers"}<input name="find" defaultValue={find} className="input w-64" placeholder="Name, email or old number" maxLength={80} /></label>
                <button className="btn">Search</button>
              </form>
              {find && !found.length && <p className="text-xs text-muted">No past customer matches &ldquo;{find}&rdquo;.</p>}
              {found.map((f) => (
                <form key={f.id} action={linkToCustomer.bind(null, b.slug, lead.id)} className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-panel px-3 py-2 text-sm">
                  <input type="hidden" name="contactId" value={f.id} />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">{fullName(f)}</div>
                    <div className="text-xs text-muted">{[f.phone, f.email].filter(Boolean).join(" · ") || "no phone or email"} · {pastHistory(f.id)}</div>
                  </div>
                  <button className="btn">This is them</button>
                </form>
              ))}
              <div className="pt-1 text-xs text-muted">Or, if they&apos;re new, type their name:</div>
            </div>
          )}
          <ActionForm action={fillInBasics.bind(null, b.slug, lead.id)} submit="Save" className="flex flex-wrap items-end gap-2">
            {needsName(c) && (
              <>
                <label className="field">First name<input name="firstName" className="input w-40" maxLength={80} /></label>
                <label className="field">Last name<input name="lastName" className="input w-40" maxLength={80} /></label>
              </>
            )}
            {isPlaceholderTitle(lead.title) && <label className="field">What&apos;s the job?<input name="title" className="input w-56" maxLength={200} placeholder={`e.g. ${b.trade === "Painting" ? "Kitchen repaint" : "Bathroom remodel"}`} /></label>}
          </ActionForm>
        </section>
      )}

      {lead.stage !== "won" && lead.stage !== "lost" && !job && (
        <nav className="card grid gap-2 p-3 text-sm sm:grid-cols-3" aria-label="Request to quote" data-lead-steps={current}>
          {steps.map(([t, d, done, href], i) => (
            <a key={t} href={href} className={`rounded-lg border px-3 py-2 ${done ? "border-good/40 bg-good/5" : i === current ? "border-accent bg-accent/10" : "border-line opacity-70"}`} data-step={i + 1}>
              <div className="font-semibold">{done ? "✓" : `${i + 1}.`} {t}</div>
              <div className="text-xs text-muted">{i === current ? <b className="text-accent">Next: </b> : null}{d}</div>
            </a>
          ))}
        </nav>
      )}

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
          {job && <p className="mt-2">Job: <Link className="text-accent hover:underline" href={`/b/${b.slug}/jobs/${job.id}`}>{job.name}</Link> · {label(job.status)}</p>}
        </section>
      </div>

      {strandedQuote && (
        <form action={fixQuoteJob.bind(null, b.slug, strandedQuote.id)} className="card flex flex-wrap items-center justify-between gap-3 border-bad/50 bg-bad/5 text-sm" data-lead-no-job>
          <span><b>⚠️ Quote {strandedQuote.number} was accepted but {job ? "its job was cancelled" : "no job was made"}.</b></span>
          <button className="btn">{job ? "Bring the job back" : "Create the job"}</button>
        </form>
      )}

      <section className="card text-sm" id="site-visit">
        {described && !booked
          ? <p className="mb-2 rounded-lg border border-good/40 bg-good/5 p-2" data-walk-not-needed>{standard ? "Standard job: the customer's answers are enough to quote on your default rates." : "The work scope is defined, so no walkthrough is needed."} Book one below only if something needs a look.</p>
          : !booked && <p className="mb-2 text-xs text-muted" data-walk-optional>Optional. If you can define the full scope from what the customer sent (photos, measurements, a call), skip it and <a className="text-accent hover:underline" href="#describe">describe the job</a>.</p>}
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="card-title mb-0"><span className="text-muted">1 · </span>Walkthrough and who walks it</div>
          {visits.some((v) => (visitCrew.get(v.id) ?? []).length) && (
            <Link className="text-xs text-accent hover:underline" href={`/chat?t=lead:${lead.id}`}>Team chat for this job →</Link>
          )}
        </div>
        {visits.length > 0 && (
          <ul className="mb-3 space-y-2">
            {visits.map((v) => {
              const crew = visitCrew.get(v.id) ?? [];
              return (
                <li key={v.id} className="rounded-lg border border-line p-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge value={v.type} />
                    <span className="font-medium">{whenLabel(v, tz)}</span>
                    {v.endsAt < new Date() && <span className="text-xs text-muted">(done)</span>}
                  </div>
                  {v.notes && <p className="mt-1 whitespace-pre-wrap text-xs text-muted">{v.notes}</p>}
                  {staff.length > 0 ? (
                    <ActionForm action={setVisitTeam.bind(null, b.slug, v.id)} submit="Save team" pendingText="Saving…" className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span className="text-xs text-muted">Team:</span>
                      {staff.map((m) => (
                        <label key={m.id} className="flex items-center gap-1.5"><input type="checkbox" name="team" value={m.id} defaultChecked={crew.some((r) => r.staffId === m.id)} />{who(m)}</label>
                      ))}
                    </ActionForm>
                  ) : (
                    <p className="mt-1 text-xs text-muted">Team: {crew.map((r) => r.name).join(", ") || "nobody yet"}</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {offer && !offer.picked && (
          <div className={`mb-3 space-y-2 rounded-lg border p-3 ${offer.noneWork ? "border-warn/50 bg-warn/5" : "border-accent/40 bg-accent/5"}`} data-walk-offer={offer.noneWork ? "none-work" : "waiting"}>
            <div className="font-semibold">{offer.noneWork ? "📅 None of the times work for the customer" : "📅 Waiting for the customer to pick a time"}</div>
            {offer.noneWork?.note && <p className="italic">&ldquo;{offer.noneWork.note}&rdquo;</p>}
            <p className="text-xs text-muted">Offered by {offer.sentByName} {offer.via.includes("link") ? "(link to send yourself)" : `by ${offer.via.join(" and ")}`}: {offer.slots.map((x) => slotLabel(x, tz)).join(" · ")}. Walking it: {staff.filter((m) => offer.team.includes(m.id)).map(who).join(", ") || "nobody"}.</p>
            <CopyField value={`${base}/v/${offer.token}`} />
            <form action={cancelWalkOffer.bind(null, b.slug, lead.id)}><button className="text-xs text-muted hover:text-bad">Take these times back</button></form>
          </div>
        )}
        {offer?.picked && <p className="mb-3 text-xs text-good" data-walk-offer="picked">✅ The customer picked {slotLabel(offer.slots[offer.picked.slot], tz)} from the times offered.</p>}
        <div className="mb-3"><JobWalkBox id={lead.id} status={walk} tz={tz} canSkip={!isCrew(user)} /></div>
        {staff.length === 0 ? (
          <p className="text-muted">Add your team (or a third-party provider) on <Link className="text-accent hover:underline" href={`/b/${b.slug}/staff`}>Crew</Link> first, then assign them here.</p>
        ) : (
          <>
          {!offer?.picked && (
            <details open={!booked && !offer && !described} className="mb-2" data-offer-form>
              <summary className="cursor-pointer font-medium text-accent">{offer ? "Send different times" : "Send the customer times to pick from"}</summary>
              <ActionForm action={offerWalkTimes.bind(null, b.slug, lead.id)} submit="Send times" pendingText="Sending…" className="mt-2 grid gap-2">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="grid grid-cols-3 gap-2" data-offer-slot={i}>
                    <label className="field">Time {i + 1}{i ? " (optional)" : ""}<input className="input" type="date" name={`date${i}`} required={i === 0} defaultValue={nextDays[i]} /></label>
                    <label className="field">From<input className="input" type="time" name={`start${i}`} defaultValue={i === 1 ? "13:00" : "10:00"} /></label>
                    <label className="field">To<input className="input" type="time" name={`end${i}`} defaultValue={i === 1 ? "14:00" : "11:00"} /></label>
                  </div>
                ))}
                <fieldset className="field">
                  <legend className="mb-1">Who walks it and describes the job</legend>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {staff.map((m) => (
                      <label key={m.id} className="flex items-center gap-1.5 font-normal text-ink"><input type="checkbox" name="team" value={m.id} defaultChecked={offer?.team.includes(m.id)} />{who(m)}</label>
                    ))}
                  </div>
                </fieldset>
                <label className="field">Notes for whoever walks it<textarea className="input" name="notes" rows={2} defaultValue={offer?.notes} placeholder="e.g. Customer wants a colour consult; measure the hallway too." /></label>
                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-1.5"><input type="checkbox" name="sms" defaultChecked={Boolean(c.phone)} disabled={!c.phone} /> Text it</label>
                  <label className="flex items-center gap-1.5"><input type="checkbox" name="email" defaultChecked={!c.phone && Boolean(c.email)} disabled={!c.email} /> Email it</label>
                </div>
                <p className="text-xs text-muted">The customer picks one on a page with your name; it&apos;s booked as a site visit with the people you ticked, who see it in their Field app (third-party providers too). Clear a time&apos;s date to offer fewer.</p>
              </ActionForm>
            </details>
          )}
          <details open={false}>
            <summary className="cursor-pointer font-medium text-accent">{visits.length ? "Book another visit directly" : "Book it directly (time already agreed)"}</summary>
            <ActionForm action={bookSiteVisit.bind(null, b.slug, lead.id)} submit="Book visit and assign team" pendingText="Booking…" className="mt-2 grid gap-2 sm:grid-cols-3" resetOnSuccess>
              <label className="field">Date<input className="input" type="date" name="date" required defaultValue={localDay(new Date(Date.now() + 864e5), tz)} /></label>
              <label className="field">From<input className="input" type="time" name="start" defaultValue="09:00" required /></label>
              <label className="field">To<input className="input" type="time" name="end" defaultValue="10:00" required /></label>
              <fieldset className="field sm:col-span-3">
                <legend className="mb-1">Who&apos;s going</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {staff.map((m) => (
                    <label key={m.id} className="flex items-center gap-1.5 font-normal text-ink"><input type="checkbox" name="team" value={m.id} />{who(m)}{m.title && <span className="text-xs text-muted">({m.title})</span>}</label>
                  ))}
                </div>
              </fieldset>
              <label className="field sm:col-span-3">Notes for the team<textarea className="input" name="notes" rows={2} placeholder="e.g. Measure the living room and hallway; customer wants a colour consult." /></label>
              <p className="text-xs text-muted sm:col-span-3">Each person gets a calendar invite and sees the visit in their Field app. Assigning people opens this job&apos;s team chat.</p>
            </ActionForm>
          </details>
          </>
        )}
      </section>

      <section className="card space-y-2 text-sm" id="describe">
        <div className="card-title mb-0"><span className="text-muted">2 · </span>Describe the job</div>
        <JobScopeBox
          id={lead.id} scope={lead.scope ?? null} walk={template} tz={tz} startOpen={!described}
          readNow={customerDraft(lead.scope) && aiProvider() ? (
            <div data-read-intake>
              <ActionForm action={readIntakeNow.bind(null, b.slug, lead.id)} submit="Read their messages into it" pendingText="Reading…" className="flex flex-wrap items-center gap-2 text-xs" buttonClassName="btn-ghost text-xs">
                <span className="text-muted">The AI reads the form, website chat, texts, emails and voicemail transcripts{lead.scope?.extractedAt ? ` (last read ${new Date(lead.scope.extractedAt).toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })})` : ""}.</span>
              </ActionForm>
            </div>
          ) : null}
        />
      </section>

      {canQuote && (
        <section className="card space-y-3 text-sm" id="quotes">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="card-title mb-0"><span className="text-muted">3 · </span>Quote</div>
            {described
              ? <form action={createQuote.bind(null, b.slug, lead.id)}><button className="btn" data-new-quote>+ New quote</button></form>
              : <span className="btn pointer-events-none opacity-50" aria-disabled data-new-quote="locked">+ New quote</span>}
          </div>
          {!described && <p className="rounded-lg border border-warn/50 bg-warn/5 p-2" data-quote-locked>Quoting opens once the work scope is defined: <a className="text-accent hover:underline" href="#describe">describe the job</a> (on a walkthrough, or from what the customer sent) and tick &ldquo;Scope complete, ready to quote&rdquo;.{template.standard ? ` For a standard job, the customer's answer to “${mainMeasure(template)?.label ?? "the main measurement"}” is enough.` : ""}</p>}
          {leadQuotes.length === 0 ? (
            described && <p className="text-muted">{standard ? "Standard job: the new quote is priced on your default rates from the customer's answers. Check it before it goes out." : "The job description is ready: a new quote starts from it (the scope for the customer, labour hours and materials per measured item, a line per task)."} An owner or manager approves every quote before it goes to the customer.</p>
          ) : (
            <ul className="divide-y divide-line">
              {leadQuotes.map((q) => (
                <li key={q.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span><Link className="font-medium hover:underline" href={`/b/${b.slug}/quotes/${q.id}`}>{q.number} · {q.title}</Link>{q.autoDraftedAt && <span className="ml-2 rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-accent" data-auto-quote>Drafted automatically</span>}</span>
                  <span className="flex items-center gap-3 text-xs text-muted">
                    <span>Cost {money(q.cost)} · profit <span className={q.price - q.cost < 0 ? "text-bad" : "text-good"}>{money(q.price - q.cost)}</span></span>
                    <span className="font-semibold text-ink">{moneyExact(q.total)}{q.taxAmount ? " incl. tax" : ""}</span>
                    <Badge value={q.status} />
                    {quoteJobs.has(q.id) && <QuoteJobLink slug={b.slug} job={quoteJobs.get(q.id)!} className="" />}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}


      {job && (
        <section className="card text-sm" id="change-orders">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-accent/5 px-3 py-2">
            <span>Crew instructions, checklist, timeline and each person&apos;s schedule</span>
            <Link className="btn" href={`/b/${b.slug}/jobs/${job.id}`}>Job plan &amp; checklist →</Link>
          </div>
          <div className="card-title">Change orders · {job.name}</div>
          <ChangeOrders jobId={job.id} list={await changeOrdersForJob(job.id)} canSend={canSendChangeOrders(user)} meId={user.id} b={b} c={c} totals={canQuote ? await revisedTotal(job.id) : undefined} />
        </section>
      )}

      <section className="card space-y-2 text-sm" id="quote-media">
        <div>
          <div className="card-title mb-0">Photos and video for the quote</div>
          <p className="text-xs text-muted">Photos of their home and a short personal video make the quote feel made for them.</p>
        </div>
        <QuoteMedia work={lead.id} media={media} />
      </section>

      <section className="card text-sm" id="ai-preview">
        <div className="card-title">AI preview for the quote</div>
        <AiPreviews work={lead.id} trade={b.trade} visuals={visuals} />
      </section>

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
            <dt className="text-muted">Referred by</dt>
            <dd data-referred-by={referrer?.id ?? ""}>{referrer ? <Link className="font-medium text-accent hover:underline" href={`/b/${b.slug}/contacts/${referrer.id}`}>{`${referrer.firstName} ${referrer.lastName}`.trim()}</Link> : <span className="text-muted">Nobody</span>}{reward ? <span className="text-xs text-good"> · they earned {rewardText(reward)} their next job</span> : null}</dd>
          </dl>
          <details className="mt-3 text-sm" data-set-referrer>
            <summary className="cursor-pointer text-xs text-accent">{referrer ? "Change who referred them" : "Referred by a customer?"}</summary>
            <ActionForm action={setReferredBy.bind(null, b.slug, lead.id)} submit="Save" className="mt-2 flex flex-wrap items-end gap-2" closeDetails>
              <select className="input max-w-xs" name="referredById" defaultValue={lead.referredById ?? ""}>
                <option value="">Nobody</option>
                {customers.filter((x) => x.id !== c.id).map((x) => <option key={x.id} value={x.id}>{`${x.firstName} ${x.lastName}`.trim() || x.phone || x.email}</option>)}
              </select>
            </ActionForm>
            {referralsOn ? <p className="mt-1 text-xs text-muted">Once this request becomes a job, they get {rewardText(rewardFor(b))} their next job.</p> : <p className="mt-1 text-xs text-muted">Referral rewards are off (Social → Marketing).</p>}
          </details>
        </section>
      </div>

      {chat && (
        <section className="card">
          <div className="card-title">Website chat with the AI assistant</div>
          <Transcript lines={transcript(chat.messages)} />
        </section>
      )}

      {!leadQuotes.length && !job && (
        <details className="card text-sm" data-not-customer>
          <summary className="cursor-pointer text-muted">Not a customer? (a login alert, a code, a sales email…)</summary>
          <form action={removeNotCustomer.bind(null, b.slug, lead.id)} className="mt-3 flex flex-wrap items-center gap-3">
            {c.email && (
              <select name="block" className="input w-auto" defaultValue="address">
                <option value="address">Also block {c.email}</option>
                <option value="domain">Also block everyone @{c.email.split("@")[1]}</option>
                <option value="">Don&apos;t block</option>
              </select>
            )}
            <button className="btn-ghost text-bad">Remove this request</button>
          </form>
          <p className="mt-2 text-xs text-muted">Deletes this request and its messages{c.email ? "; blocked senders never become leads again (Inbox → Phone & email to undo)" : ""}.</p>
        </details>
      )}
      <section className="card" data-other-requests>
        <div className="card-title">{others.length > 1 ? `Other requests from ${c.firstName}` : `Another job for ${c.firstName}?`}</div>
        {others.length > 1 && (
          <ul className="divide-y divide-line text-sm">
            {others.filter((o) => o.id !== lead.id).map((o) => (
              <li key={o.id} className="flex items-center gap-3 py-2">
                <Link className="text-accent hover:underline" href={`/b/${b.slug}/leads/${o.id}`}>{o.number ? `${o.number} · ` : ""}{o.title}</Link>
                <Badge value={o.stage} /><span className="ml-auto text-xs text-muted">{fmtDate(o.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
        <ActionForm action={addRequestForCustomer.bind(null, b.slug, lead.id)} submit="Add as a separate request" className="mt-3 flex flex-wrap items-end gap-2">
          <label className="field">If they asked about a different job, start its own request
            <input className="input w-72" name="title" maxLength={200} placeholder="e.g. Fence staining" />
          </label>
        </ActionForm>
      </section>
    </div>
  );
}
