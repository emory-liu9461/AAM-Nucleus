import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { ProspectSend } from "@/components/ProspectSend";
import { bulkProspects } from "@/app/bulk-actions";
import { requireBusinessPage } from "@/lib/session";
import { businessTz, localDay } from "@/lib/calendar";
import { publicSite } from "@/lib/site-defaults";
import { callHoursNow, outreachSettings, placesConfigured, prospectsFor } from "@/lib/prospects";
import { buildProspectsNow, callOutcome, convertProspect, markProspectEmailed, redraftProspectEmail, saveOutreachSettings, saveProspectEmail, setProspectStatus } from "@/app/prospect-actions";
import type { Prospect } from "@/db/schema";

const STATUS: [Prospect["status"], string][] = [
  ["new", "Not contacted yet"], ["emailed", "Emailed"], ["called", "Called, no answer / left message"], ["follow_up", "Follow up on a date"],
  ["interested", "Interested"], ["not_interested", "Not interested"], ["do_not_contact", "Do not contact (asked not to)"],
];
const statusLabel = (s: string) => (s === "converted" ? "Added to Contacts" : STATUS.find(([k]) => k === s)?.[1] ?? s);

export default async function ProspectsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ view?: string; skip?: string }> }) {
  const [{ slug }, { view: v, skip }] = await Promise.all([params, searchParams]);
  const { business: b } = await requireBusinessPage(slug, "manage_business");
  const view = v === "follow_up" || v === "all" || v === "call" ? v : "today";
  const s = outreachSettings(b);
  const tz = businessTz(b);
  const list = await prospectsFor(b, view);
  const hours = callHoursNow(tz);
  const legalAddress = publicSite(b).content.legal?.address;
  const base = `/b/${b.slug}/social/prospects`;
  const sendable = (p: Prospect) => p.email && p.emailBody && !["do_not_contact", "not_interested", "converted"].includes(p.status);

  return (
    <div className="max-w-5xl space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Prospects: today&apos;s cold email and call list</h1>
        <p className="text-sm text-muted">Every morning Nucleus finds {s.perDay} local businesses that hire {b.trade.toLowerCase()} ({s.kinds.slice(0, 3).join(", ")}…), with their phone, website and the email they publish, plus a suggested email and call opener for each.</p>
      </div>

      {!placesConfigured() && <div className="card border-warn/40 text-sm" data-places-missing>To search for businesses, add <code>GOOGLE_PLACES_API_KEY</code> in Vercel: a Google Cloud API key with <b>Places API (New)</b> turned on (Google Cloud → APIs &amp; Services). About 12 businesses a day costs a few dollars a month, often inside Google&apos;s free monthly allowance.</div>}
      {!legalAddress && <div className="card border-warn/40 text-sm">Canada&apos;s anti-spam law requires your mailing address in every commercial email. Add it under Website content → Legal (business address).</div>}

      <details className="card" open={!s.enabled} data-outreach-settings>
        <summary className="cursor-pointer"><span className="card-title">⚙️ What to look for</span> <span className="ml-2 text-xs text-muted">{s.enabled ? `On · ${s.perDay} a day · ${s.cities.length} cities` : "Off"}</span></summary>
        <ActionForm action={saveOutreachSettings.bind(null, b.slug)} submit="Save" className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="enabled" defaultChecked={s.enabled} /> Build a new list every morning</label>
          <label className="field">Kinds of business (one per line)<textarea className="input" name="kinds" rows={6} defaultValue={s.kinds.join("\n")} /><span className="font-normal">Businesses that hire you for their clients or properties.</span></label>
          <label className="field">Cities (one per line)<textarea className="input" name="cities" rows={6} defaultValue={s.cities.join("\n")} placeholder={"Whitby, ON\nOshawa, ON"} /><span className="font-normal">Empty = your website&apos;s service areas.</span></label>
          <label className="field">New prospects a day<input className="input" type="number" name="perDay" min={3} max={40} defaultValue={s.perDay} /></label>
          <label className="field">Your name (signs the emails and calls)<input className="input" name="senderName" defaultValue={s.senderName} placeholder="e.g. Emory" /></label>
        </ActionForm>
        <ActionForm action={buildProspectsNow.bind(null, b.slug)} submit="Find prospects now" pendingText="Searching… (up to a minute)" className="mt-3" buttonClassName="btn-ghost"><span /></ActionForm>
      </details>

      <details className="card text-sm" data-outreach-rules>
        <summary className="cursor-pointer font-semibold">⚖️ Staying within Canadian rules (read once)</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
          <li><b>Emails (CASL):</b> only to an address the business publishes on its own website, about work that fits their role. Nucleus saves the page it was found on as your proof, and skips sites that say &ldquo;no unsolicited messages&rdquo; (those are call-only). Every email names you, gives your phone and mailing address and an opt-out; keep those lines.</li>
          <li><b>Send from your own mailbox</b>, one at a time, with the buttons below. Don&apos;t use Nucleus&apos;s customer email service or a bulk tool for this.</li>
          <li><b>No cold texts.</b> Texting needs consent first; call or email instead.</li>
          <li><b>Calls:</b> a real person, no recorded or AI voices. Call in the allowed hours ({hours.text}, their time). If anyone says &ldquo;don&apos;t contact us&rdquo;, mark <b>Do not contact</b>: they&apos;re never listed again.</li>
          <li><b>Follow up at most twice</b>, then stop. Unsubscribe replies: mark Do not contact the same day (the law allows 10 business days).</li>
          <li>This is general guidance, not legal advice.</li>
        </ul>
      </details>

      <nav className="flex gap-2 text-sm" data-prospect-tabs>
        {([["call", "📞 Call mode"], ["today", "Today's list"], ["follow_up", "Follow-ups due"], ["all", "All"]] as const).map(([k, l]) => (
          <Link key={k} href={`${base}?view=${k}`} className={`rounded-full px-3 py-1 ${view === k ? "bg-accent text-white" : "border border-line"}`}>{l}</Link>
        ))}
        <span className={`ml-auto self-center text-xs ${hours.ok ? "text-good" : "text-muted"}`}>{hours.ok ? "📞 Good time to call" : `📞 Outside calling hours (${hours.text})`}</span>
      </nav>

      {view === "call" && (() => {
        const skipped = (skip ?? "").split(",").filter(Boolean);
        const queue = list.filter((p) => !skipped.includes(p.id));
        const p = queue[0];
        if (!p) return <p className="card text-sm" data-call-done>{list.length ? "That's everyone you skipped left. " : "No calls left for today. "}<Link className="text-accent hover:underline" href={`${base}?view=call`}>Start over</Link></p>;
        const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
        return (
          <section className="card space-y-3" data-call-mode={p.id}>
            <div className="flex items-baseline justify-between text-xs text-muted"><span>Call {list.length - queue.length + 1} of {list.length}</span><span>{p.status === "new" ? "First call" : statusLabel(p.status)}</span></div>
            <div>
              <div className="text-lg font-semibold">{p.name}</div>
              <div className="text-sm text-muted">{p.kind} · {p.city}{p.website ? " · " : ""}{p.website && <a className="text-accent hover:underline" href={p.website} target="_blank" rel="noreferrer">website</a>}</div>
            </div>
            <a className="btn block py-3 text-center text-lg" href={`tel:${p.phone!.replace(/[^\d+]/g, "")}`} data-call-dial>📞 Call {p.phone}</a>
            {!hours.ok && <p className="text-xs text-bad">Outside calling hours ({hours.text}): better to email, or call later.</p>}
            <div className="rounded-lg bg-accent/5 p-3 text-sm" data-call-opener>{p.callOpener}</div>
            {p.notes && <p className="whitespace-pre-line text-xs text-muted">{p.notes}</p>}
            <form action={callOutcome.bind(null, b.slug, p.id)} className="space-y-2">
              <input className="input w-full text-sm" name="note" placeholder="Note: who you spoke to, what they said" />
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <button className="btn-ghost py-2" name="status" value="no_answer">🔁 No answer</button>
                <button className="btn py-2" name="status" value="interested">👍 Interested</button>
                <button className="btn-ghost py-2" name="status" value="follow_up">📅 Follow up</button>
                <button className="btn-ghost py-2" name="status" value="not_interested">👎 Not interested</button>
                <button className="btn-ghost py-2 text-bad" name="status" value="do_not_contact">⛔ Do not contact</button>
                <Link className="btn-ghost py-2 text-center" href={`${base}?view=call&skip=${[...skipped, p.id].join(",")}`}>Skip ›</Link>
              </div>
              <label className="flex items-center gap-2 text-xs text-muted">Follow up on <input className="input py-1 text-xs" type="date" name="followUpOn" min={tomorrow} /> (empty: in a week; no answer: in 2 days)</label>
            </form>
          </section>
        );
      })()}

      {view !== "call" && list.length === 0 && <p className="card text-sm text-muted">{view === "today" ? (s.enabled ? "Today's list is built each morning. Press \"Find prospects now\" to build it now." : "Turn on the daily list above, or press \"Find prospects now\".") : "Nothing here yet."}</p>}

      {view !== "call" && list.length > 1 && (
        <ActionForm action={bulkProspects.bind(null, b.slug)} id="bulk-prospects" submit="Apply to ticked" className="flex flex-wrap items-center gap-2 text-sm" buttonClassName="btn-ghost text-xs">
          <span className="text-xs text-muted">Ticked prospects:</span>
          <select name="status" className="input w-auto py-1 text-xs" defaultValue="not_interested">{STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </ActionForm>
      )}
      <div className="space-y-3">
        {view !== "call" && list.map((p) => (
          <section key={p.id} className="card space-y-2 text-sm" data-prospect={p.status}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="font-semibold"><input type="checkbox" name="ids" value={p.id} form="bulk-prospects" className="mr-2" aria-label="Pick" />{p.name}</div>
                <div className="text-xs text-muted">{p.kind}{p.category ? ` · ${p.category}` : ""} · {p.city}{p.rating ? ` · ★ ${p.rating} (${p.reviews})` : ""}{p.listDay !== localDay(new Date(), tz) ? ` · listed ${p.listDay}` : ""}</div>
              </div>
              <span className="rounded-full border border-line px-2 py-0.5 text-xs">{statusLabel(p.status)}</span>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {p.phone && <a className="text-accent hover:underline" href={`tel:${p.phone.replace(/[^\d+]/g, "")}`}>📞 {p.phone}</a>}
              {p.website && <a className="text-accent hover:underline" href={p.website} target="_blank" rel="noreferrer">🌐 Website</a>}
              {p.email && <span>✉️ {p.email} {p.emailSource && <a className="text-xs text-muted hover:underline" href={p.emailSource} target="_blank" rel="noreferrer">(published here)</a>}</span>}
            </div>
            {p.why && <p className="text-xs text-muted">Why them: {p.why}</p>}

            {sendable(p) && (
              <details className="rounded-lg border border-line p-2" open={p.status === "new" && view === "today"} data-prospect-email>
                <summary className="cursor-pointer text-xs font-semibold">✍️ Suggested email</summary>
                <ActionForm action={saveProspectEmail.bind(null, b.slug, p.id)} submit="Save changes" className="mt-2 grid gap-2" buttonClassName="btn-ghost text-xs">
                  <input className="input" name="subject" defaultValue={p.emailSubject ?? ""} aria-label="Subject" />
                  <textarea className="input font-normal" name="body" rows={10} defaultValue={p.emailBody ?? ""} aria-label="Email" />
                </ActionForm>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <ProspectSend to={p.email!} subject={p.emailSubject ?? ""} body={p.emailBody ?? ""} onSent={markProspectEmailed.bind(null, b.slug, p.id)} />
                  <ActionForm action={redraftProspectEmail.bind(null, b.slug, p.id)} submit="↻ Write it again" pendingText="Writing…" buttonClassName="text-xs text-accent hover:underline"><span /></ActionForm>
                </div>
                <p className="mt-1 text-xs text-muted">Save your edits first, then send: the buttons use the saved version.</p>
              </details>
            )}
            {p.phone && !["do_not_contact", "converted"].includes(p.status) && (
              <details className="rounded-lg border border-line p-2" data-prospect-call>
                <summary className="cursor-pointer text-xs font-semibold">📞 Call opener</summary>
                <p className="mt-1 text-xs">{p.callOpener}</p>
              </details>
            )}
            {p.notes && <p className="whitespace-pre-line text-xs text-muted">{p.notes}</p>}

            {p.status !== "converted" && (
              <div className="flex flex-wrap items-end gap-2">
                <ActionForm action={setProspectStatus.bind(null, b.slug, p.id)} submit="Save" className="flex flex-wrap items-end gap-2" buttonClassName="btn-ghost text-xs">
                  <select className="input py-1 text-xs" name="status" defaultValue={p.status}>{STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                  <input className="input py-1 text-xs" type="date" name="followUpOn" defaultValue={p.followUpOn ?? ""} aria-label="Follow up on" />
                  <input className="input py-1 text-xs" name="note" placeholder="Note (who you spoke to…)" />
                </ActionForm>
                {["interested", "follow_up", "emailed", "called"].includes(p.status) && <ActionForm action={convertProspect.bind(null, b.slug, p.id)} submit="➕ Add to Contacts" buttonClassName="btn-ghost text-xs"><span /></ActionForm>}
              </div>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
