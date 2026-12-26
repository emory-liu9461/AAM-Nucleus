import Link from "next/link";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { markJobsReplied, markReplied, markThreadReplied, replyToContact } from "@/app/messages-actions";
import { sendInboxReply } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { Transcript } from "@/components/Transcript";
import { fmtDate, fmtDateTime, label } from "@/lib/format";
import { requireSession } from "@/lib/session";
import { groupThreads, messageFeed, type MessageItem, type MessageThread } from "@/lib/messages";
import { transcript } from "@/lib/assistant";
import { SmsBox } from "@/components/SmsBox";
import { jobLabel, shownTitle } from "@/lib/names";

/*
 * Every exchange with customers and leads, across all businesses this person can see:
 * texts, WhatsApp, emails, website chats (the chatbot), quote forms and calls. Not replied first, then replied.
 */

export const dynamic = "force-dynamic";

const KIND: Record<string, string> = { sms: "Text", whatsapp: "WhatsApp", email: "Email", messenger: "Facebook", instagram: "Instagram", chat: "Chatbot", form: "Website form", call: "Call" };
const FROM: Record<string, string> = { team: "You: ", ai: "AI: ", auto: "Automatic: ", customer: "" };

type Q = { view?: string; who?: string; via?: string; b?: string; sort?: string; open?: string; job?: string };

export default async function MessagesPage({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const { user, businesses } = await requireSession();
  const scope = q.b ? businesses.filter((b) => b.slug === q.b) : businesses;

  // Opening an item goes through /messages/open/<id>, which marks it read first.

  // One entry per person: their texts, calls, emails, chats and forms together.
  const all = groupThreads(await messageFeed(user.id, scope));
  const filtered = all.filter(
    (t) =>
      (q.view === "waiting" ? t.unread : q.view === "replied" ? !t.unread : true) &&
      (q.who === "lead" || q.who === "customer" ? t.who === q.who : true) &&
      (q.via && KIND[q.via] ? t.kinds.includes(q.via as MessageItem["kind"]) : true),
  );
  const oldest = q.sort === "old";
  const byTime = (a: MessageThread, b: MessageThread) => (oldest ? a.latest.at.getTime() - b.latest.at.getTime() : b.latest.at.getTime() - a.latest.at.getTime());
  const unread = filtered.filter((t) => t.unread).sort(byTime);
  const read = filtered.filter((t) => !t.unread).sort(byTime);
  // ?open= takes a person (contact id) or a single item id (older links).
  const open = all.find((t) => t.key === q.open) ?? all.find((t) => t.items.some((i) => i.id === q.open)) ?? null;
  const totalUnread = all.filter((t) => t.unread).length;

  const link = (patch: Partial<Q>) => {
    const p = new URLSearchParams(Object.entries({ ...q, ...patch }).filter(([, v]) => v) as [string, string][]);
    return `?${p}`;
  };
  const Pill = ({ k, v, text, count }: { k: keyof Q; v: string; text: string; count?: number }) => (
    <Link href={link({ [k]: v, open: q.open })} className={`rounded-md px-2.5 py-1 ${(q[k] ?? "") === v ? "bg-bg font-semibold text-ink" : "text-muted hover:text-ink"}`}>
      {text}{count !== undefined ? ` (${count})` : ""}
    </Link>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Messages</h1>
          <p className="text-sm text-muted">Every text, WhatsApp message, email, chatbot conversation, website form and call with your leads and customers{businesses.length > 1 ? ", across all businesses" : ""}.</p>
        </div>

      </div>

      <div className="card flex flex-wrap items-center gap-x-5 gap-y-2 p-2 text-sm">
        <div className="flex flex-wrap gap-1"><Pill k="view" v="" text="All" count={all.length} /><Pill k="view" v="waiting" text="Not replied" count={totalUnread} /><Pill k="view" v="replied" text="Replied" /></div>
        <div className="flex flex-wrap gap-1"><Pill k="who" v="" text="Everyone" /><Pill k="who" v="lead" text="Leads" /><Pill k="who" v="customer" text="Customers" /></div>
        <div className="flex flex-wrap gap-1"><Pill k="via" v="" text="All methods" /><Pill k="via" v="sms" text="Text" /><Pill k="via" v="whatsapp" text="WhatsApp" /><Pill k="via" v="messenger" text="Facebook" /><Pill k="via" v="instagram" text="Instagram" /><Pill k="via" v="email" text="Email" /><Pill k="via" v="chat" text="Chatbot" /><Pill k="via" v="form" text="Website form" /><Pill k="via" v="call" text="Calls" /></div>
        <div className="flex flex-wrap gap-1"><Pill k="sort" v="" text="Newest first" /><Pill k="sort" v="old" text="Oldest first" /></div>
        {businesses.length > 1 && (
          <div className="flex flex-wrap gap-1">
            <Pill k="b" v="" text="All businesses" />
            {businesses.map((b) => <Pill key={b.id} k="b" v={b.slug} text={b.name} />)}
          </div>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-[400px_1fr]">
        <aside className="card p-0">
          {filtered.length === 0 && <p className="p-4 text-sm text-muted">Nothing here. Texts, WhatsApp messages, emails, website chats, quote forms and calls appear as they come in.</p>}
          <div className="max-h-[75vh] overflow-y-auto">
            {[["Not replied", unread], ["Replied", read]].map(([title, list]) =>
              (list as MessageThread[]).length ? (
                <div key={title as string}>
                  <div className="sticky top-0 z-10 border-b border-line bg-panel px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{title as string} · {(list as MessageThread[]).length}</div>
                  <ul className="divide-y divide-line">
                    {(list as MessageThread[]).map((t) => <Row key={t.key} t={t} active={open?.key === t.key} href={link({ open: t.key, job: undefined })} multi={businesses.length > 1} />)}
                  </ul>
                </div>
              ) : null,
            )}
          </div>
        </aside>
        {open ? (open.contactIds.length ? <ThreadDetail t={open} focus={q.job} linkTo={(job?: string) => link({ open: open.key, job })} /> : <Detail i={open.items[0]} />) : <section className="card text-sm text-muted">Pick a conversation to read and reply.</section>}
      </div>
    </div>
  );
}

function Row({ t, active, href, multi }: { t: MessageThread; active: boolean; href: string; multi: boolean }) {
  const i = t.latest;
  return (
    <li>
      {/* A plain link (no pre-loading). */}
      <a href={href} className={`block px-3 py-2.5 hover:bg-bg ${active ? "bg-bg" : ""}`}>
        <div className="flex items-center gap-2">
          {t.unread ? <span className="h-2 w-2 shrink-0 rounded-full bg-accent" title="Not replied yet" /> : <span className="w-2 shrink-0" />}
          <span className={`min-w-0 flex-1 truncate text-sm ${t.unread ? "font-semibold" : ""}`}>{t.name}</span>
          {t.items.length > 1 && <span className="rounded-full bg-bg px-1.5 text-[10px] font-semibold text-muted" title={`${t.items.length} messages and calls`}>{t.items.length}</span>}
          <span className={`rounded px-1.5 text-[10px] font-semibold uppercase ${t.who === "customer" ? "bg-good/15 text-good" : "bg-accent/10 text-accent"}`}>{t.who === "customer" ? "Customer" : "Lead"}</span>
          <span className="text-[11px] text-muted">{fmtDateTime(i.at)}</span>
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 pl-4 text-[11px] text-muted">
          <span className="font-semibold uppercase tracking-wide">{t.kinds.map((k) => KIND[k]).join(" · ")}</span>
          {multi && <><span className="h-1.5 w-1.5 rounded-full" style={{ background: t.business.color }} /><span className="truncate">{t.business.name}</span></>}
          {t.leadStage && t.who === "lead" && <span>· {label(t.leadStage)}</span>}
          {t.flag && <span className={t.flag === "Booked" ? "text-good" : "text-bad"}>· {t.flag}</span>}
        </div>
        <div className={`mt-0.5 truncate pl-4 text-xs ${t.unread ? "text-ink" : "text-muted"}`}>{FROM[i.from]}{i.snippet}</div>
      </a>
    </li>
  );
}

/** Everything with one person in one timeline, and one reply box. */
async function ThreadDetail({ t, focus, linkTo }: { t: MessageThread; focus?: string; linkTo: (job?: string) => string }) {
  const b = t.business;
  const bizIds = t.businesses.map((x) => x.id);
  const slugOf = new Map(t.businesses.map((x) => [x.id, x.slug]));
  const nameOf = new Map(t.businesses.map((x) => [x.id, x.name]));
  const tradeOf = new Map((bizIds.length ? await db.select({ id: schema.businesses.id, trade: schema.businesses.trade }).from(schema.businesses).where(inArray(schema.businesses.id, bizIds)) : []).map((x) => [x.id, x.trade]));
  const multiBiz = t.businesses.length > 1;
  const convIds = t.items.filter((i) => i.kind !== "call" && i.kind !== "form").map((i) => i.id);
  const callIds = t.items.filter((i) => i.kind === "call").map((i) => i.id);
  const formIds = t.items.filter((i) => i.kind === "form").map((i) => i.id);
  const [convs, msgs, callRows, formRows, contactRow, personLeads, personJobs] = await Promise.all([
    convIds.length ? db.select().from(schema.chatConversations).where(and(inArray(schema.chatConversations.id, convIds), inArray(schema.chatConversations.businessId, bizIds))) : Promise.resolve([]),
    convIds.length ? db.select().from(schema.inboxMessages).where(and(inArray(schema.inboxMessages.conversationId, convIds), inArray(schema.inboxMessages.businessId, bizIds))) : Promise.resolve([]),
    callIds.length ? db.select().from(schema.calls).where(and(inArray(schema.calls.id, callIds), inArray(schema.calls.businessId, bizIds))) : Promise.resolve([]),
    formIds.length ? db.select().from(schema.leads).where(and(inArray(schema.leads.id, formIds), inArray(schema.leads.businessId, bizIds))) : Promise.resolve([]),
    t.contactIds.length ? db.select().from(schema.contacts).where(inArray(schema.contacts.id, t.contactIds)) : Promise.resolve([]),
    t.contactIds.length ? db.select().from(schema.leads).where(and(inArray(schema.leads.contactId, t.contactIds), inArray(schema.leads.businessId, bizIds))) : Promise.resolve([]),
    t.contactIds.length ? db.select().from(schema.jobs).where(and(inArray(schema.jobs.contactId, t.contactIds), inArray(schema.jobs.businessId, bizIds))) : Promise.resolve([]),
  ]);
  // Their requests and jobs, grouped Open (requests) / Active (booked jobs) / Closed.
  type Work = { key: string; href: string; title: string; number: string | null; kind: "Job" | "Request"; businessId: string; leadIds: Set<string>; status: string; at: Date };
  const leadsWithJob = new Set(personJobs.map((j) => j.leadId).filter(Boolean));
  const work: Work[] = [
    ...personJobs.map((j) => ({ key: j.id, href: `/b/${slugOf.get(j.businessId)}/jobs`, title: jobLabel(j.name, tradeOf.get(j.businessId) ?? ""), number: j.number, kind: "Job" as const, businessId: j.businessId, leadIds: new Set(j.leadId ? [j.leadId] : []), status: j.status, at: j.createdAt })),
    ...personLeads.filter((l) => !leadsWithJob.has(l.id) && l.stage !== "won").map((l) => ({ key: l.id, href: `/b/${slugOf.get(l.businessId)}/leads/${l.id}`, title: shownTitle(l.title, tradeOf.get(l.businessId) ?? ""), number: l.number, kind: "Request" as const, businessId: l.businessId, leadIds: new Set([l.id]), status: l.stage, at: l.createdAt })),
  ].sort((a, z) => z.at.getTime() - a.at.getTime());
  // Which messages belong to which job: same business, and the same request when we know it
  // (calls and messages not tied to another request of that business belong to every one there).
  const focused = work.find((w) => w.key === focus) ?? null;
  const isClosedSt = (st: string) => st === "completed" || st === "closed" || st === "cancelled" || st === "lost";
  /**
   * Each message, call or form goes under one job: the job/request it's linked to, otherwise the newest
   * open job or request with that business (most messages are about the work in progress).
   */
  const assign = (bizId: string, leadId: string | null | undefined): Work | null => {
    if (leadId) {
      const linked = work.find((w) => w.businessId === bizId && w.leadIds.has(leadId));
      if (linked) return linked;
    }
    const here = work.filter((w) => w.businessId === bizId);
    return here.find((w) => !isClosedSt(w.status)) ?? here[0] ?? null;
  };
  const belongs = (bizId: string, leadId: string | null | undefined) => !focused || assign(bizId, leadId)?.key === focused.key;
  const convLead = new Map(convs.map((cv) => [cv.id, cv.leadId]));
  const isClosed = (st: string) => st === "completed" || st === "closed" || st === "cancelled" || st === "lost";
  // Open: requests still being quoted. Active: booked jobs (scheduled or underway). Closed: done, cancelled or lost.
  const openWork = work.filter((w) => w.kind === "Request" && !isClosed(w.status));
  const activeWork = work.filter((w) => w.kind === "Job" && !isClosed(w.status));
  const closedWork = work.filter((w) => isClosed(w.status));
  // The person may be on file with more than one business: show their details from all of them.
  const c = contactRow.find((x) => x.id === t.contactId) ?? contactRow[0];
  const phones = [...new Set(contactRow.map((x) => x.phone).filter(Boolean))] as string[];
  const emails = [...new Set(contactRow.map((x) => x.email).filter(Boolean))] as string[];
  const AUTHOR: Record<string, string> = { customer: "Customer", assistant: "AI assistant", staff: "Team", system: "Automatic" };
  const CH: Record<string, string> = { sms: "Text", whatsapp: "WhatsApp", email: "Email", messenger: "Facebook", instagram: "Instagram" };
  type Entry = { at: Date; key: string; node: React.ReactNode; biz: string; lead: string | null | undefined };
  const entries: Entry[] = [
    ...msgs.map((m) => ({
      at: m.createdAt, key: m.id, biz: m.businessId, lead: m.leadId ?? (m.conversationId ? convLead.get(m.conversationId) : null),
      node: (
        <div className={`flex flex-col ${m.direction === "out" ? "items-end" : "items-start"}`}>
          <div className={`max-w-[80%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 ${m.direction === "out" ? "bg-accent text-white" : "border border-line bg-panel"}`}>
            {m.channel === "email" && m.subject && <div className={`mb-1 text-xs font-semibold ${m.direction === "out" ? "text-white/85" : "text-muted"}`}>{m.subject}</div>}
            {m.body}
          </div>
          <span className="mt-0.5 text-[11px] text-muted">{CH[m.channel] ?? m.channel}{multiBiz ? ` · ${nameOf.get(m.businessId)}` : ""} · {AUTHOR[m.author]} · {fmtDateTime(m.createdAt)}{m.status === "failed" && <span className="text-bad"> · failed to send</span>}</span>
        </div>
      ),
    })),
    ...callRows.map((call) => ({
      at: call.createdAt, key: call.id, biz: call.businessId, lead: null,
      node: (
        <div className="mx-auto w-full max-w-md rounded-lg border border-dashed border-line bg-panel px-3 py-2 text-center text-xs">
          <div className="font-semibold">
            {call.status === "voicemail" ? `Voicemail${call.recordingSeconds ? ` (${call.recordingSeconds}s)` : ""}` : call.status === "missed" ? "Missed call" : call.status === "answered" ? `Answered call${call.durationSec ? ` · ${Math.max(1, Math.round(call.durationSec / 60))} min` : ""}` : "Incoming call"}
            {call.textedBack ? " · texted back automatically" : ""}
          </div>
          <div className="text-muted">{multiBiz ? `${nameOf.get(call.businessId)} · ` : ""}{fmtDateTime(call.createdAt)}</div>
          {call.recordingUrl && <audio controls preload="none" src={`/api/recordings/${call.id}`} className="mt-1.5 w-full" />}
        </div>
      ),
    })),
    ...formRows.map((l) => ({
      at: l.createdAt, key: l.id, biz: l.businessId, lead: l.id,
      node: (
        <div className="w-full rounded-lg border border-line bg-panel p-3 text-sm">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">Website form{multiBiz ? ` · ${nameOf.get(l.businessId)}` : ""} · {fmtDateTime(l.createdAt)}</div>
          <div className="mt-1 font-semibold">{l.title}</div>
          {l.notes && <p className="mt-1 whitespace-pre-wrap">{l.notes}</p>}
          <div className="mt-1 text-xs text-muted">{[l.intake?.timeline && `Start: ${l.intake.timeline}`, l.intake?.budgetRange && `Budget: ${l.intake.budgetRange}`, l.intake?.marketingConsent === "yes" && "OK to send offers"].filter(Boolean).join(" · ")}</div>
          <Link className="mt-1 inline-block text-xs text-accent hover:underline" href={`/b/${slugOf.get(l.businessId)}/leads/${l.id}`}>Open lead →</Link>
        </div>
      ),
    })),
    ...convs.filter((cv) => cv.channel === "web").map((cv) => ({
      at: cv.createdAt, key: cv.id, biz: cv.businessId, lead: cv.leadId,
      node: (
        <details open={t.items.length === 1} className="w-full rounded-lg border border-line bg-panel p-3 text-sm">
          <summary className="cursor-pointer text-[11px] font-semibold uppercase tracking-wide text-muted">Website chat with the AI · {fmtDateTime(cv.createdAt)}{cv.summary ? ` · ${cv.summary}` : ""}</summary>
          <div className="mt-2"><Transcript lines={transcript(cv.messages ?? [])} /></div>
        </details>
      ),
    })),
  ].filter((e) => belongs(e.biz, e.lead)).sort((a, z) => a.at.getTime() - z.at.getTime());

  // Sections: one per job/request (open first), each with its own messages in time order.
  type Kindish = "text" | "call" | "form" | "chat" | "email" | "message";
  const kindOf = (key: string): Kindish => {
    const m = msgs.find((x) => x.id === key);
    if (m) return m.channel === "email" ? "email" : m.channel === "sms" || m.channel === "whatsapp" ? "text" : "message";
    if (callRows.some((x) => x.id === key)) return "call";
    if (formRows.some((x) => x.id === key)) return "form";
    return "chat";
  };
  const countText = (list: Entry[]) => {
    const n: Record<Kindish, number> = { text: 0, call: 0, form: 0, chat: 0, email: 0, message: 0 };
    for (const e of list) n[kindOf(e.key)]++;
    const word: Record<Kindish, [string, string]> = { text: ["text", "texts"], call: ["call", "calls"], form: ["web form", "web forms"], chat: ["chat", "chats"], email: ["email", "emails"], message: ["message", "messages"] };
    return (Object.keys(n) as Kindish[]).filter((k) => n[k]).map((k) => `${n[k]} ${word[k][n[k] === 1 ? 0 : 1]}`).join(", ");
  };
  const byWork = new Map<string, Entry[]>();
  for (const e of entries) {
    const w = assign(e.biz, e.lead);
    const k = w?.key ?? "none";
    (byWork.get(k) ?? byWork.set(k, []).get(k)!).push(e);
  }
  // Per job: is the customer waiting for a reply? (their last message/call/form is newer than our last reply
  // on that job, or than when someone marked the job replied).
  const handledRows = work.length ? await db.select().from(schema.messageHandled).where(inArray(schema.messageHandled.itemId, work.map((w) => w.key))) : [];
  const handledAt = new Map(handledRows.map((h) => [h.itemId, h.handledAt?.getTime() ?? 0]));
  const msgById = new Map(msgs.map((m) => [m.id, m]));
  const callById = new Map(callRows.map((k) => [k.id, k]));
  const status = new Map<string, "waiting" | "replied">();
  for (const w of work) {
    const k = w.key;
    const list = byWork.get(k) ?? [];
    let lastCustomer = 0, lastReply = 0;
    for (const e of list) {
      const m = msgById.get(e.key);
      const at = e.at.getTime();
      if (m) {
        if (m.direction === "in") lastCustomer = Math.max(lastCustomer, at);
        else if (m.author === "staff" || m.author === "assistant") lastReply = Math.max(lastReply, at);
      } else if (callById.has(e.key)) {
        const st = callById.get(e.key)!.status;
        if (st === "missed" || st === "voicemail") lastCustomer = Math.max(lastCustomer, at);
      } else lastCustomer = Math.max(lastCustomer, at); // a website form or chat
    }
    // Nothing from the customer filed under this job: it needs a reply only while it's a brand-new
    // request nobody has answered or marked replied yet.
    if (!lastCustomer) {
      status.set(k, w.status === "new" && !lastReply && !handledAt.has(k) ? "waiting" : "replied");
      continue;
    }
    status.set(k, lastCustomer > Math.max(lastReply, handledAt.get(k) ?? 0) && lastCustomer > Date.now() - 30 * 864e5 ? "waiting" : "replied");
  }
  const waitingJobs = [...status].filter(([, v]) => v === "waiting").map(([k]) => k);

  const sections = [
    ...[...activeWork, ...openWork, ...closedWork].filter((w) => byWork.has(w.key)).map((w) => ({ key: w.key, work: w as Work | null, entries: byWork.get(w.key)!, counts: countText(byWork.get(w.key)!) })),
    ...(byWork.has("none") ? [{ key: "none", work: null as Work | null, entries: byWork.get("none")!, counts: countText(byWork.get("none")!) }] : []),
  ];

  // Reply options: each conversation we already have with them (from its own business),
  // or start a text/email from the business they last contacted.
  const options: [string, string][] = [];
  const smsValues: string[] = []; // reply options that send a text (for the text-cost meter)
  const latestBiz = t.latest.business;
  const latestContact = contactRow.find((x) => x.businessId === latestBiz.id) ?? c;
  for (const ch of ["sms", "whatsapp", "messenger", "instagram", "email"]) {
    const list = convs.filter((cv) => cv.channel === ch && belongs(cv.businessId, cv.leadId)).sort((a, z) => z.updatedAt.getTime() - a.updatedAt.getTime());
    const seenBiz = new Set<string>();
    for (const cv of list) {
      if (seenBiz.has(cv.businessId)) continue;
      seenBiz.add(cv.businessId);
      options.push([`conv:${slugOf.get(cv.businessId)}:${cv.id}`, `${CH[ch]}${multiBiz ? ` from ${nameOf.get(cv.businessId)}` : ""}`]);
      if (ch === "sms") smsValues.push(options[options.length - 1][0]);
    }
    if (!list.length && (ch === "sms" || ch === "email")) {
      // Start one from the business they last contacted, or whichever business has that detail on file.
      const has = (x: (typeof contactRow)[number]) => Boolean(ch === "sms" ? x.phone : x.email);
      const inScope = (x: (typeof contactRow)[number]) => has(x) && (!focused || x.businessId === focused.businessId);
      const who = latestContact && inScope(latestContact) ? latestContact : contactRow.find(inScope);
      if (who) options.push([`${ch}:${slugOf.get(who.businessId)}:${who.id}`, `${CH[ch]}${multiBiz ? ` from ${nameOf.get(who.businessId)}` : ""}`]);
      if (who && ch === "sms") smsValues.push(options[options.length - 1][0]);
    }
  }
  const lastIn = [...msgs].filter((m) => m.direction === "in").sort((a, z) => z.createdAt.getTime() - a.createdAt.getTime())[0];
  const preferred = lastIn ? options.find(([v]) => v.endsWith(`:${lastIn.conversationId}`))?.[0] : undefined;
  const digits = (c?.phone ?? "").replace(/[^\d+]/g, "");
  const unreadIds = t.items.filter((i) => i.unread).map((i) => i.id);

  return (
    <section className="card flex min-h-[60vh] flex-col p-0">
      <header className="flex flex-wrap items-center gap-3 border-b border-line p-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 font-semibold">{t.name}
            <span className={`rounded px-1.5 text-[10px] font-semibold uppercase ${t.who === "customer" ? "bg-good/15 text-good" : "bg-accent/10 text-accent"}`}>{t.who === "customer" ? "Customer" : "Lead"}</span>
          </div>
          <div className="text-xs text-muted">{t.kinds.map((k) => KIND[k]).join(" · ")} · {[...phones, ...emails].join(" · ") || t.sub} · {t.businesses.map((x) => <span key={x.id} className="mr-1.5"><span style={{ color: x.color }}>●</span> {x.name}</span>)}</div>
        </div>
        {digits && <a className="btn-ghost text-xs" href={`tel:${digits}`}>Call</a>}
        {t.contactId && <Link className="btn-ghost text-xs" href={`/b/${b.slug}/contacts/${t.contactId}`}>Profile</Link>}
        {t.leadId && <Link className="btn-ghost text-xs" href={`/b/${b.slug}/leads/${t.leadId}`}>View lead</Link>}
        <form action={markThreadReplied.bind(null, t.unread ? unreadIds : t.items.map((i) => i.id), t.unread)}><button className="btn-ghost text-xs" title={t.unread ? "E.g. you called or replied from your own phone" : undefined}>{t.unread ? "Mark as replied" : "Mark as not replied"}</button></form>
      </header>
      {work.length > 0 && (
        <form action={markJobsReplied.bind(null, unreadIds, waitingJobs)} className="grid gap-3 border-b border-line p-3 text-sm">
          {([["Open", openWork], ["Active", activeWork], ["Closed", closedWork]] as [string, Work[]][]).map(([title, list]) => (
            <div key={title}>
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{title} · {list.length}</div>
              {list.length === 0 ? <p className="text-xs text-muted">None</p> : (
                <ul className="space-y-1">
                  {list.map((w) => (
                    <li key={w.key} className={`flex items-center justify-between gap-2 rounded-md px-1.5 py-1 ${focused?.key === w.key ? "bg-accent/10 ring-1 ring-accent/40" : "hover:bg-bg"}`}>
                      {status.get(w.key) === "waiting" ? <input type="checkbox" name="jobs" value={w.key} title="Select to mark this job replied" aria-label={`Mark ${w.title} replied`} /> : <span className="w-[13px]" />}
                      <a href={linkTo(focused?.key === w.key ? undefined : w.key)} className="min-w-0 flex-1 truncate" title="Show only what's about this job">
                        {w.number && <span className="mr-1.5 rounded bg-bg px-1.5 font-mono text-xs font-semibold">{w.number}</span>}<span className="font-semibold">{nameOf.get(w.businessId)}</span> · {w.title}
                        <span className="text-xs text-muted"> · {w.kind} · {fmtDate(w.at)}</span>
                      </a>
                      {status.get(w.key) === "waiting" && <span className="pill shrink-0 bg-bad/15 text-[10px] text-bad">Needs reply</span>}
                      {status.get(w.key) === "replied" && <span className="pill shrink-0 bg-good/15 text-[10px] text-good">Replied</span>}
                      <span className={`pill shrink-0 text-[10px] ${isClosed(w.status) ? "bg-gray-500/15 text-muted" : "bg-accent/10 text-accent"}`}>{label(w.status)}</span>
                      <Link href={w.href} className="shrink-0 text-xs text-accent hover:underline">Open →</Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
          {waitingJobs.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button className="btn-ghost py-1 text-xs">Mark selected jobs as replied</button>
              <span className="text-muted">{waitingJobs.length === 1 ? "1 job is" : `${waitingJobs.length} jobs are`} waiting for a reply. Tick the ones you&apos;ve answered (e.g. by phone).</span>
            </div>
          )}
        </form>
      )}
      {focused && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-accent/5 px-3 py-2 text-xs">
          <span>Showing only <strong>{nameOf.get(focused.businessId)} · {focused.title}</strong>: its form, texts, calls and emails.</span>
          <a href={linkTo(undefined)} className="font-semibold text-accent hover:underline">Show everything</a>
        </div>
      )}
      <div className="max-h-[60vh] flex-1 space-y-4 overflow-y-auto bg-bg p-4 text-sm">
        {entries.length === 0 && <p className="text-center text-xs text-muted">Nothing yet for this job.</p>}
        {sections.map((sec) => (
          // Click the job's title bar to collapse or expand its messages.
          <details key={sec.key} open className="group space-y-2.5">
            <summary className="sticky top-0 z-10 -mx-4 flex cursor-pointer list-none flex-wrap items-center gap-2 border-y border-line bg-panel/95 px-4 py-1.5 text-xs backdrop-blur [&::-webkit-details-marker]:hidden">
              <span className="text-muted transition group-open:rotate-90" aria-hidden>▸</span>
              {sec.work ? (
                <>
                  <span style={{ color: t.businesses.find((x) => x.id === sec.work!.businessId)?.color }}>●</span>
                  <span className="font-semibold">{nameOf.get(sec.work.businessId)}</span>
                  {sec.work.number && <span className="rounded bg-bg px-1.5 font-mono font-semibold">{sec.work.number}</span>}
                  <span className="min-w-0 truncate">{sec.work.title}</span>
                  <span className={`pill text-[10px] ${isClosed(sec.work.status) ? "bg-gray-500/15 text-muted" : "bg-accent/10 text-accent"}`}>{label(sec.work.status)}</span>
                  <span className="text-muted">{sec.counts}</span>
                  <span className="ml-auto flex items-center gap-3">
                    {!focused && <a href={linkTo(sec.work.key)} className="font-semibold text-accent hover:underline">Reply</a>}
                    <Link href={sec.work.href} className="text-accent hover:underline">Open →</Link>
                  </span>
                </>
              ) : <span className="font-semibold text-muted">Not linked to a job · {sec.counts}</span>}
            </summary>
            {sec.entries.map((e) => <div key={e.key}>{e.node}</div>)}
          </details>
        ))}
      </div>
      {!focused ? (
        <p className="border-t border-line p-3 text-sm text-muted">To reply, click a job or request above. Replies go out from that job&apos;s business and stay with that job.</p>
      ) : options.length > 0 ? (
        <ActionForm action={replyToContact.bind(null, focused?.kind === "Request" ? focused.key : ([...(focused?.leadIds ?? [])][0] ?? t.leadId))} submit="Send" pendingText="Sending…" className="space-y-2 border-t border-line p-3" resetOnSuccess>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="text-muted">Reply by</span>
            {options.map(([v, l], k) => (
              <label key={v} className="flex items-center gap-1.5"><input type="radio" name="via" value={v} defaultChecked={preferred ? v === preferred : k === 0} />{l}</label>
            ))}
          </div>
          <SmsBox name="body" required rows={3} className="input" placeholder="Type a message…" when={{ radioName: "via", values: smsValues }} />
          <p className="text-xs text-muted">Sent from {focused ? nameOf.get(focused.businessId) : multiBiz ? "the business shown next to each option" : b.name}. Replying yourself pauses the AI for that conversation.</p>
        </ActionForm>
      ) : (
        <p className="border-t border-line p-3 text-xs text-muted">No phone or email on file to reply from Nucleus. Add them on the profile.</p>
      )}
    </section>
  );
}

async function Detail({ i }: { i: MessageItem }) {
  const b = i.business;
  const header = (
    <header className="flex flex-wrap items-center gap-3 border-b border-line p-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 font-semibold">{i.name}
          <span className={`rounded px-1.5 text-[10px] font-semibold uppercase ${i.who === "customer" ? "bg-good/15 text-good" : "bg-accent/10 text-accent"}`}>{i.who === "customer" ? "Customer" : "Lead"}</span>
        </div>
        <div className="text-xs text-muted">{KIND[i.kind]} · {i.sub} · <span style={{ color: b.color }}>●</span> {b.name}</div>
      </div>
      {i.contactId && <Link className="btn-ghost text-xs" href={`/b/${b.slug}/contacts/${i.contactId}`}>Profile</Link>}
      {i.leadId && <Link className="btn-ghost text-xs" href={`/b/${b.slug}/leads/${i.leadId}`}>View lead</Link>}
      <form action={markReplied.bind(null, i.id, i.unread)}><button className="btn-ghost text-xs" title={i.unread ? "E.g. you called or replied from your own phone" : undefined}>{i.unread ? "Mark as replied" : "Mark as not replied"}</button></form>
    </header>
  );

  if (i.kind === "call") {
    const [call] = await db.select().from(schema.calls).where(eq(schema.calls.id, i.id));
    return (
      <section className="card flex flex-col p-0">
        {header}
        <div className="space-y-3 p-4 text-sm">
          <p><span className="font-medium">{i.snippet}</span> · {fmtDateTime(i.at)}</p>
          {call?.recordingUrl && <audio controls preload="none" src={`/api/recordings/${call.id}`} className="w-full" />}
          <div className="flex flex-wrap gap-2">
            <a className="btn" href={`tel:${call?.fromNumber ?? ""}`}>Call back</a>
            <Link className="btn-ghost" href={`/b/${b.slug}/inbox/calls`}>All calls</Link>
          </div>
        </div>
      </section>
    );
  }

  if (i.kind === "form") {
    const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.id, i.id));
    const [c] = lead ? await db.select().from(schema.contacts).where(eq(schema.contacts.id, lead.contactId)) : [];
    const it = lead?.intake ?? {};
    const answers: [string, string | undefined][] = [
      ["When to start", it.timeline], ["Ideal start date", it.startDate ? fmtDate(it.startDate) : undefined], ["Budget", it.budgetRange], ["Property", it.propertyType], ["Owns it", it.homeowner],
      ["Preferred visit day", it.preferredDate], ["Best way to reach", it.contactMethod], ["Best time", it.bestTime], ["How often", it.frequency],
      ["Heard about you", it.heardAbout], ["Address", [c?.address, c?.city, it.zip ?? c?.zip].filter(Boolean).join(", ") || undefined],
      ["Offers and tips", it.marketingConsent === "yes" ? "Yes, OK to send" : undefined],
    ];
    const digits = (c?.phone ?? "").replace(/[^\d+]/g, "");
    return (
      <section className="card flex flex-col p-0">
        {header}
        <div className="space-y-3 p-4 text-sm">
          <div className="font-semibold">{lead?.title}</div>
          {lead?.notes && <p className="whitespace-pre-wrap rounded-lg bg-bg p-3">{lead.notes}</p>}
          <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
            {answers.filter(([, v]) => v).map(([k, v]) => (
              <div key={k} className="flex gap-2"><dt className="text-muted">{k}:</dt><dd>{v}</dd></div>
            ))}
          </dl>
          {lead?.attribution?.page && <p className="text-xs text-muted">Sent from {lead.attribution.page}{lead.attribution.utmSource ? ` · ad: ${lead.attribution.utmSource}${lead.attribution.utmCampaign ? ` / ${lead.attribution.utmCampaign}` : ""}` : ""}</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            {digits && <a className="btn" href={`tel:${digits}`}>Call</a>}
            {digits && <a className="btn-ghost" href={`sms:${digits}`}>Text</a>}
            {c?.email && <a className="btn-ghost" href={`mailto:${c.email}?subject=${encodeURIComponent(`Your ${lead?.title ?? "quote"} request`)}`}>Email</a>}
            <Link className="btn-ghost" href={`/b/${b.slug}/leads/${i.id}`}>Open lead</Link>
          </div>
          <p className="text-xs text-muted">Moving the lead past &ldquo;New&rdquo; (e.g. Contacted) also marks this as handled.</p>
        </div>
      </section>
    );
  }

  if (i.kind === "chat") {
    const [conv] = await db.select().from(schema.chatConversations).where(eq(schema.chatConversations.id, i.id));
    return (
      <section className="card flex flex-col p-0">
        {header}
        <div className="p-4">
          {conv?.summary && <p className="text-sm"><span className="font-medium">Summary:</span> {conv.summary}</p>}
          <Transcript lines={transcript(conv?.messages ?? [])} />
          <p className="mt-2 text-xs text-muted">Website chats are answered by the AI assistant. To follow up, call or text them from the lead.</p>
        </div>
      </section>
    );
  }

  const msgs = await db.select().from(schema.inboxMessages).where(and(eq(schema.inboxMessages.conversationId, i.id), eq(schema.inboxMessages.businessId, b.id))).orderBy(asc(schema.inboxMessages.createdAt));
  const AUTHOR: Record<string, string> = { customer: "Customer", assistant: "AI assistant", staff: "Team", system: "Automatic" };
  return (
    <section className="card flex min-h-[60vh] flex-col p-0">
      {header}
      <div className="max-h-[55vh] flex-1 space-y-2.5 overflow-y-auto bg-bg p-4 text-sm">
        {msgs.map((m) => (
          <div key={m.id} className={`flex flex-col ${m.direction === "out" ? "items-end" : "items-start"}`}>
            <div className={`max-w-[80%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 ${m.direction === "out" ? "bg-accent text-white" : "border border-line bg-panel"}`}>
              {m.channel === "email" && m.subject && <div className={`mb-1 text-xs font-semibold ${m.direction === "out" ? "text-white/85" : "text-muted"}`}>{m.subject}</div>}
              {m.body}
            </div>
            <span className="mt-0.5 text-[11px] text-muted">{AUTHOR[m.author]} · {fmtDateTime(m.createdAt)}{m.status === "failed" && <span className="text-bad"> · failed to send</span>}</span>
          </div>
        ))}
      </div>
      <ActionForm action={sendInboxReply.bind(null, b.slug, i.id)} submit={i.kind === "sms" ? "Send text" : i.kind === "whatsapp" ? "Send WhatsApp" : i.kind === "messenger" || i.kind === "instagram" ? "Send message" : "Send email"} pendingText="Sending…" className="space-y-2 border-t border-line p-3" resetOnSuccess>
        {i.kind === "sms" ? (
          <SmsBox name="body" required rows={2} className="input" placeholder="Type a message…" />
        ) : (
          <textarea name="body" required rows={i.kind === "email" ? 5 : 2} className="input" placeholder={i.kind === "email" ? "Write your reply… (your signature is added automatically)" : "Type a message…"} />
        )}
        <p className="text-xs text-muted">Sent from {b.name}. Replying yourself pauses the AI for this conversation.</p>
      </ActionForm>
    </section>
  );
}
