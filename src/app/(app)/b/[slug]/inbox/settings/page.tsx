import { headers } from "next/headers";
import { saveTrackingNumbers, updateEmailSettings, updatePhoneSettings, updateSpamProtection } from "@/app/actions";
import { leadSource } from "@/db/schema";
import { label } from "@/lib/format";
import { GUARD, aiPerDay, blockedToday } from "@/lib/spam-guard";
import { ActionForm } from "@/components/ActionForm";
import { CopyField } from "@/components/CopyField";
import { assistantConfigured } from "@/lib/assistant";
import { aiProviderName } from "@/lib/ai-provider";
import { emailSettings, postmarkConfigured } from "@/lib/email";
import { requireBusinessPage } from "@/lib/session";
import { DEFAULT_PHONE, phoneSettings } from "@/lib/sms";
import { appBase, prettyPhone, twilioConfigured } from "@/lib/twilio";
import { filteredEmails, unmatchedEmails } from "@/lib/app-settings";
import { businessTz } from "@/lib/calendar";
import { businessTexting, twilioBillThisMonth } from "@/lib/twilio-usage";
import { AI_REPLIES_PER_HOUR } from "@/lib/sms";

function Status({ ok, label }: { ok: boolean; label: string }) {
  return <span className={`pill ${ok ? "bg-green-500/15 text-green-700 dark:text-green-300" : "bg-amber-500/15 text-amber-700 dark:text-amber-300"}`}>{ok ? "✓" : "!"} {label}</span>;
}

import { saveQuickReplies } from "@/app/reply-actions";
import { quickReplies } from "@/lib/reply-help";

export default async function InboxSettings({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { business: b } = await requireBusinessPage(slug, "manage_business");
  const base = appBase(await headers());
  const p = phoneSettings(b);
  const e = emailSettings(b);
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)); // Twilio's billing month is in UTC
  const [bill, use] = twilioConfigured() ? await Promise.all([twilioBillThisMonth(), businessTexting(b.id, monthStart)]) : [{ error: "" }, null as never];
  const inboundToken = process.env.POSTMARK_INBOUND_TOKEN;
  const stopped = await blockedToday(b);
  const [unmatched, filtered] = await Promise.all([unmatchedEmails(), filteredEmails(b.id)]);
  const stoppedTotal = stopped.chat + stopped.text + stopped.call + stopped.ai;

  return (
    <div className="max-w-4xl space-y-6">
      <section className="card space-y-3">
        <div className="card-title">Connections</div>
        <div className="flex flex-wrap gap-2">
          <Status ok={twilioConfigured()} label="Twilio (calls & texts)" />
          <Status ok={postmarkConfigured() && Boolean(inboundToken)} label="Postmark (email)" />
          <Status ok={assistantConfigured()} label={`AI replies (${aiProviderName()})`} />
          <Status ok={Boolean(process.env.APP_URL)} label="APP_URL set" />
        </div>
        <p className="text-xs text-muted">
          These are set in Vercel → aam-nucleus → Settings → Environment Variables: <code>TWILIO_ACCOUNT_SID</code>, <code>TWILIO_AUTH_TOKEN</code>,{" "}
          <code>POSTMARK_SERVER_TOKEN</code>, <code>POSTMARK_INBOUND_TOKEN</code>, <code>DEEPSEEK_API_KEY</code> (or <code>ANTHROPIC_API_KEY</code>), and <code>APP_URL</code> (your Nucleus address, e.g. https://app.yourcompany.com).
          The website chat is set up separately under Social → AI assistant.
        </p>
      </section>

      <section className="card space-y-4">
        <div>
          <div className="card-title mb-1">Phone: calls and texts (Twilio)</div>
          <p className="text-sm text-muted">Customers call or text this business&apos;s Twilio number. Calls ring your phones; texts land in the Inbox and the AI can reply.</p>
        </div>
        <ActionForm action={updatePhoneSettings.bind(null, b.slug)} submit="Save phone settings" className="grid gap-3 sm:grid-cols-2">
          <label className="field">Twilio number for this business
            <input className="input" name="number" defaultValue={p.number ? prettyPhone(p.number) : ""} placeholder="(555) 123-4567" />
          </label>
          <label className="field">Ring for (seconds) before voicemail
            <input className="input" type="number" name="ringSeconds" min={10} max={60} defaultValue={p.ringSeconds} />
          </label>
          <label className="field sm:col-span-2">Phones that ring for incoming calls (one per line; they ring at the same time)
            <textarea className="input" name="forwardTo" rows={2} defaultValue={p.forwardTo.map(prettyPhone).join("\n")} placeholder={"(555) 222-3333  ← your cell\n(555) 444-5555  ← office manager"} />
          </label>
          <div className="space-y-2 text-sm sm:col-span-2">
            <label className="flex items-center gap-2"><input type="checkbox" name="whisper" defaultChecked={p.whisper} /> Say &ldquo;Call for {b.name}&rdquo; when you answer</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="voicemail" defaultChecked={p.voicemail} /> Take a voicemail when nobody answers</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="transcribeVoicemail" defaultChecked={p.transcribeVoicemail} /> Write out voicemails and read them into the job description (Twilio, about 5¢ a minute)</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="missedCallTextBack" defaultChecked={p.missedCallTextBack} /> Text missed callers automatically</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="smsAssistant" defaultChecked={p.smsAssistant} /> AI replies to texts and WhatsApp messages (answers questions, books site visits)</label>
            <label className="flex items-start gap-2"><input type="checkbox" name="crewReplyTexts" defaultChecked={Boolean(p.crewReplyTexts)} className="mt-1" /> <span>Text the crew on a job when its customer replies<span className="block text-xs text-muted">They always see it in the Field app for free. This also sends them a short text (each one is a billed Twilio text), at most one per job every 30 minutes.</span></span></label>
          </div>
          <fieldset className="space-y-2 rounded-lg border border-line p-3 text-sm sm:col-span-2">
            <legend className="px-1 font-medium">WhatsApp</legend>
            <label className="flex items-center gap-2"><input type="checkbox" name="whatsapp" defaultChecked={Boolean(b.phoneSettings?.whatsapp)} /> Customers can message this business on WhatsApp</label>
            <label className="field">WhatsApp number (leave blank if it&apos;s the Twilio number above)
              <input className="input" name="whatsappNumber" defaultValue={b.phoneSettings?.whatsappNumber ? prettyPhone(b.phoneSettings.whatsappNumber) : ""} placeholder="Same as the Twilio number" />
            </label>
            <p className="text-xs text-muted">
              Turn this on after Twilio approves your WhatsApp sender (Twilio Console → Messaging → Senders → WhatsApp senders; it uses your Meta Business account and usually takes a few days).
              In the sender&apos;s settings, set <strong>Webhook URL for incoming messages</strong> to the same address as texts: <span className="font-mono">{`${base}/api/twilio/sms`}</span>.
              WhatsApp lets you reply freely within 24 hours of the customer&apos;s last message; after that, text or call them.
            </p>
          </fieldset>
          <label className="field sm:col-span-2">Missed-call text ({"{business}"} becomes the business name)
            <textarea className="input" name="missedCallMessage" rows={2} maxLength={320} defaultValue={b.phoneSettings?.missedCallMessage ?? ""} placeholder={DEFAULT_PHONE.missedCallMessage} />
          </label>
        </ActionForm>
        <details className="text-sm" open={!p.number}>
          <summary className="cursor-pointer font-medium">How to connect Twilio</summary>
          <ol className="mt-2 list-decimal space-y-2 pl-5 text-muted">
            <li>In the Twilio Console, buy a local number for this business (Phone Numbers → Buy a number), and enter it above.</li>
            <li>Register for business texting (Messaging → Regulatory compliance → A2P 10DLC). US carriers block texts from unregistered numbers; approval can take a few days.</li>
            <li>
              Open the number&apos;s settings. Under <strong>Voice → A call comes in</strong>, choose Webhook, HTTP POST, and paste:
              <div className="mt-1"><CopyField value={`${base}/api/twilio/voice`} /></div>
            </li>
            <li>
              Under <strong>Messaging → A message comes in</strong>, choose Webhook, HTTP POST, and paste:
              <div className="mt-1"><CopyField value={`${base}/api/twilio/sms`} /></div>
            </li>
            <li>
              {twilioConfigured() ? (
                <>Account keys: <span className="font-medium text-good">already done</span>. Your Twilio Account SID and Auth Token are set once for all businesses, so there&apos;s nothing to add here. Just buy the number in the same Twilio account.</>
              ) : (
                <>Once, for all businesses: copy your Account SID and Auth Token (Console home) into Vercel as <code>TWILIO_ACCOUNT_SID</code> and <code>TWILIO_AUTH_TOKEN</code>, set <code>APP_URL</code>, and redeploy.</>
              )}
            </li>
          </ol>
          <p className="mt-2 text-xs text-muted">The same two addresses work for every business. Nucleus tells them apart by the number that was called or texted.</p>
        </details>
      </section>

      <section className="card space-y-3" id="quick-replies" data-quick-replies>
        <div>
          <div className="card-title mb-1">⚡ Saved replies</div>
          <p className="text-sm text-muted">One tap from the reply box in Inbox. One per line as <code>Label | message</code>. <code>{"{first}"}</code> becomes the customer&apos;s first name, <code>{"{business}"}</code> your business name. Empty the box to go back to the standard ones.</p>
        </div>
        <ActionForm action={saveQuickReplies.bind(null, b.slug)} submit="Save replies" className="grid gap-2">
          <textarea className="input font-mono text-xs" name="replies" rows={7} defaultValue={quickReplies(b).map((r) => `${r.label} | ${r.text}`).join("\n")} />
        </ActionForm>
      </section>

      <section className="card space-y-3" id="tracking" data-tracking-numbers>
        <div>
          <div className="card-title mb-1">📞 Tracking numbers: which ad made the phone ring</div>
          <p className="text-sm text-muted">Buy an extra Twilio number for each place you advertise (Google Local Services Ads, your Google profile, a flyer or truck sign) and put that number there. Calls and texts to it ring and reply like your main line, but the lead is tagged with that source, so the Dashboard shows cost per job for each one. In Twilio, point each number at the same two webhooks as your main number (above).</p>
        </div>
        <ActionForm action={saveTrackingNumbers.bind(null, b.slug)} submit="Save tracking numbers" className="grid gap-2">
          {Array.from({ length: Math.min(8, (b.phoneSettings?.trackingNumbers?.length ?? 0) + 2) }).map((_, i) => {
            const t = b.phoneSettings?.trackingNumbers?.[i];
            return (
              <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr]">
                <input className="input" name={`tn_${i}`} defaultValue={t ? prettyPhone(t.number) : ""} placeholder="Twilio number, e.g. (416) 555-0100" aria-label="Tracking number" />
                <select className="input" name={`ts_${i}`} defaultValue={t?.source ?? (i === 0 ? "lsa" : "google")} aria-label="Source">
                  {leadSource.enumValues.filter((s) => !["repeat", "phone", "referral"].includes(s)).map((s) => <option key={s} value={s}>{label(s)}</option>)}
                </select>
                <input className="input" name={`tl_${i}`} defaultValue={t?.label ?? ""} placeholder="Where it's posted (optional)" aria-label="Where it's posted" />
              </div>
            );
          })}
        </ActionForm>
        <p className="text-xs text-muted">Replies go out from your main number. Each extra Canadian or US number is about $1.15 a month in Twilio.</p>
      </section>

      {twilioConfigured() && (
        <section className="card space-y-3">
          <div>
            <div className="card-title mb-1">Phone and texting costs this month</div>
            <p className="text-xs text-muted">Twilio charges per text segment (160 plain characters, or only 70 if a text has emoji or special characters) and per call minute.</p>
          </div>
          {"error" in bill ? (
            <p className="text-sm text-muted">{bill.error}</p>
          ) : (
            <div className="space-y-1 text-sm">
              <div className="flex justify-between font-semibold"><span>Twilio bill so far (all businesses)</span><span>{bill.currency === "USD" ? "US$" : `${bill.currency} `}{bill.total.toFixed(2)}</span></div>
              {bill.lines.map((l) => (
                <div key={l.label} className="flex justify-between text-muted"><span>{l.label} · {l.detail}</span><span>{l.price.toFixed(2)}</span></div>
              ))}
            </div>
          )}
          <div className="grid gap-2 border-t border-line pt-3 text-sm sm:grid-cols-3">
            <div><div className="text-xs text-muted">{b.name}: texts sent</div><div className="font-semibold">{use.sent.toLocaleString()} <span className="font-normal text-muted">({use.segments.toLocaleString()} billed segments)</span></div></div>
            <div><div className="text-xs text-muted">Texts received</div><div className="font-semibold">{use.received.toLocaleString()}</div></div>
            <div><div className="text-xs text-muted">Calls</div><div className="font-semibold">{use.calls.toLocaleString()} <span className="font-normal text-muted">({use.callMinutes.toLocaleString()} min)</span></div></div>
          </div>
          <p className="text-xs text-muted">
            Segments by sender: AI assistant {use.byWho.assistant}, automatic texts (missed-call text-backs, links) {use.byWho.system}, your team {use.byWho.staff}.
            {use.unicode > 0 && ` ${use.unicode} text${use.unicode === 1 ? "" : "s"} went out with emoji or special characters, at the pricier rate.`}
          </p>
          <details className="text-xs text-muted">
            <summary className="cursor-pointer">How Nucleus keeps this low</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>Curly quotes, long dashes and similar characters are swapped for plain ones before sending, so texts stay in 160-character segments. Automatic texts also leave out emoji.</li>
              <li>The AI keeps text replies under 300 characters, never replies to short codes or automated senders, and stops after {AI_REPLIES_PER_HOUR} replies in an hour to one person (you get a heads-up instead).</li>
              <li>A missed caller gets at most one text-back every 12 hours, however many times they try.</li>
              <li>Text alerts to your team carry just the headline and a link; the email has the details. Turning off text alerts you don&apos;t need (Settings → Alerts) saves the most.</li>
              <li>Calls aren&apos;t recorded. Voicemails are capped at 2 minutes and, if you turn it on above, written out by Twilio (English only) and read into the request&apos;s job description.</li>
              <li>The box you type a text in shows how many segments it will use.</li>
            </ul>
          </details>
        </section>
      )}

      <section className="card space-y-3" data-spam-protection>
        <div>
          <div className="card-title mb-1">Spam protection</div>
          <p className="text-sm text-muted">
            Every AI reply, text and forwarded call costs a little, so Nucleus cuts off anyone flooding your website chat, number or quote form long before it adds up. Real customers never come close to these limits.
          </p>
        </div>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          <li><strong className="text-fg">Website chat:</strong> {GUARD.chatPerIpPerHour} messages an hour and {GUARD.chatPerIpPerDay} a day from one visitor, 40 per chat, 1,000 characters per message, {GUARD.newChatsPerDay} new chats a day in total.</li>
          <li><strong className="text-fg">Texts:</strong> after {GUARD.textsPerNumberPerHour} texts in an hour (or {GUARD.textsPerNumberPerDay} in a day) from one number, its texts are still saved in the Inbox but get no AI reply and no alerts. The AI also stops after {AI_REPLIES_PER_HOUR} replies an hour to one person and never answers short codes or other robots.</li>
          <li><strong className="text-fg">Calls:</strong> a number that calls more than {GUARD.callsPerNumberPerHour} times in an hour (or {GUARD.callsPerNumberPerDay} in a day) gets a busy signal, and so does anything past {GUARD.callsPerHour} calls an hour in total. Missed-call text-backs stop at {GUARD.textBacksPerDay} a day and voicemail write-outs at {GUARD.transcriptionsPerDay} a day.</li>
          <li><strong className="text-fg">Quote form:</strong> 5 requests per 10 minutes from one visitor, and a hidden field that catches bots.</li>
          <li><strong className="text-fg">Alerts:</strong> at most {GUARD.alertTextsPerHour} alert texts an hour to your team; the emails still go.</li>
        </ul>
        <p className="text-sm" data-spam-stopped>
          {stoppedTotal
            ? <>Stopped in the last 24 hours: {stopped.chat} chat message{stopped.chat === 1 ? "" : "s"}, {stopped.text} text{stopped.text === 1 ? "" : "s"}, {stopped.call} call{stopped.call === 1 ? "" : "s"}, {stopped.ai} AI repl{stopped.ai === 1 ? "y" : "ies"} over the daily limit.</>
            : <span className="text-muted">Nothing stopped in the last 24 hours.</span>}
        </p>
        <ActionForm action={updateSpamProtection.bind(null, b.slug)} submit="Save spam protection" className="grid gap-3 sm:grid-cols-2">
          <label className="flex items-start gap-2 text-sm sm:col-span-2">
            <input type="checkbox" name="confirmLeads" defaultChecked={b.phoneSettings?.confirmLeads !== false} className="mt-1" />
            <span>
              Ask website customers to confirm it&apos;s really them
              <span className="block text-xs text-muted">After a quote request or chat booking, one text goes to the number they gave (&ldquo;We got a request from you for a quote at 12 Oak St… Reply YES to confirm, or NO if this wasn&apos;t you&rdquo;), or an email with a confirm button if there&apos;s no phone. A NO cancels the visit and alerts you. Requests show &ldquo;Unconfirmed&rdquo; until they answer.</span>
            </span>
          </label>
          <label className="field">
            AI replies per day, all channels
            <input className="input" type="number" name="aiPerDay" min={10} max={5000} defaultValue={b.phoneSettings?.aiPerDay ?? ""} placeholder={String(GUARD.aiPerDay)} />
            <span className="text-xs text-muted">Website chat, texts, email and Messenger together. Past it, the AI stops for the day (the chat asks people to call or use the form) and you get one alert. Now {aiPerDay(b)}.</span>
          </label>
          <label className="field">
            Blocked numbers
            <textarea className="input" name="blocked" rows={3} defaultValue={(b.phoneSettings?.blocked ?? []).map(prettyPhone).join("\n")} placeholder={"(555) 987-6543\n+1 555 222 0000"} />
            <span className="text-xs text-muted">One per line. Their calls get a busy signal and their texts are ignored. You can also block a number from its conversation in the Inbox.</span>
          </label>
        </ActionForm>
        <details className="text-xs text-muted">
          <summary className="cursor-pointer">More protection in your Twilio account</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Billing → set a usage trigger or auto-recharge limit so a surprise can&apos;t run the balance up.</li>
            <li>Voice → Settings → Geo permissions, and Messaging → Settings → Geo permissions: allow only the countries you work in. This stops costly international calls and texts.</li>
            <li>Phone number → Voice: turn on Twilio&apos;s spam call screening (it labels or blocks known robocallers).</li>
          </ul>
        </details>
      </section>

      <section className="card space-y-4">
        <div>
          <div className="card-title mb-1">Email (Postmark)</div>
          <p className="text-sm text-muted">Emails to this address land in the Inbox, and the AI can reply in the same thread.</p>
        </div>
        <ActionForm action={updateEmailSettings.bind(null, b.slug)} submit="Save email settings" className="grid gap-3 sm:grid-cols-2">
          <label className="field">Address customers email
            <input className="input" name="inboundAddress" type="email" defaultValue={b.emailSettings?.inboundAddress ?? ""} placeholder={b.email ?? "hello@yourcompany.com"} />
          </label>
          <label className="field">Send replies from
            <input className="input" name="fromAddress" type="email" defaultValue={b.emailSettings?.fromAddress ?? ""} placeholder={e.fromAddress ?? "hello@yourcompany.com"} />
          </label>
          <label className="field">Sender name<input className="input" name="fromName" defaultValue={b.emailSettings?.fromName ?? ""} placeholder={b.name} /></label>
          <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" name="aiReplies" defaultChecked={e.aiReplies} /> AI replies to emails</label>
          <label className="field sm:col-span-2">Signature (added to every email)
            <textarea className="input" name="signature" rows={3} defaultValue={b.emailSettings?.signature ?? ""} placeholder={e.signature} />
          </label>
          <label className="field sm:col-span-2">Never treat these senders as customers
            <textarea className="input font-mono text-xs" name="blockedSenders" rows={2} defaultValue={(b.emailSettings?.blockedSenders ?? []).join("\n")} placeholder={"supplier@example.com\n@newsletter-company.com"} data-blocked-senders />
            <span className="font-normal">One per line. A whole address, or <code>@domain.com</code> for everyone there. Their emails never become leads.</span>
          </label>
        </ActionForm>
        <p className="text-xs text-muted">Only customers become leads. Logins, verification codes, security alerts, receipts, newsletters and other automated mail (Instagram, Google, Microsoft, banks, suppliers&apos; systems…) are kept out of Leads and the Inbox, and the AI never answers them.</p>
        {filtered.length > 0 && (
          <details className="rounded-lg border border-line p-3 text-sm" data-filtered-emails>
            <summary className="cursor-pointer font-medium">Recent emails kept out of Leads ({filtered.length})</summary>
            <p className="mt-1 text-xs text-muted">If a real customer ended up here (rare), reply to them from your own mailbox.</p>
            <ul className="mt-2 space-y-1">
              {filtered.map((m) => (
                <li key={m.at} className="rounded-md bg-bg p-2 text-xs">
                  <span className="font-medium">{m.subject}</span> · {m.from} · <span className="text-muted">{m.why} · {new Date(m.at).toLocaleString("en-CA", { timeZone: businessTz(b), dateStyle: "medium", timeStyle: "short" })}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        {unmatched.length > 0 && (
          <div className="rounded-lg border border-amber-400/50 bg-amber-500/5 p-3 text-sm" data-unmatched-emails>
            <div className="font-medium">Emails that reached Nucleus but matched no business</div>
            <p className="mt-1 text-xs text-muted">
              Postmark passed these on, but none of their addresses equals a business&apos;s <strong>Address customers email</strong>. Put the address it was sent to in that box
              (for the right business) and save. New emails to it will then land in that Inbox. A forwarding confirmation code from Gmail or Outlook shows here too.
            </p>
            <ul className="mt-2 space-y-2">
              {unmatched.map((m) => (
                <li key={m.at} className="rounded-md bg-bg p-2 text-xs">
                  <div><span className="text-muted">Sent to</span> <span className="font-mono">{m.to.join(", ") || "?"}</span> · <span className="text-muted">from</span> {m.from || "?"} · {new Date(m.at).toLocaleString("en-CA", { timeZone: businessTz(b), dateStyle: "medium", timeStyle: "short" })}</div>
                  <div className="font-medium">{m.subject || "(no subject)"}</div>
                  {m.preview && <div className="mt-0.5 break-words text-muted">{m.preview}</div>}
                </li>
              ))}
            </ul>
          </div>
        )}
        <details className="text-sm" open={!postmarkConfigured()}>
          <summary className="cursor-pointer font-medium">How to connect Postmark</summary>
          <ol className="mt-2 list-decimal space-y-2 pl-5 text-muted">
            <li>Create a Postmark account and a Server. Under <strong>Sender Signatures</strong>, verify your domain (add the DNS records it shows) so replies come from your address and don&apos;t land in spam.</li>
            <li>Copy the Server API token into Vercel as <code>POSTMARK_SERVER_TOKEN</code>. Make up a long random secret for <code>POSTMARK_INBOUND_TOKEN</code>, add both, and redeploy.</li>
            <li>
              In the server&apos;s <strong>Default Inbound Stream → Settings</strong>, set the webhook URL to:
              <div className="mt-1">
                {inboundToken ? <CopyField value={`${base}/api/email/inbound/${inboundToken}`} /> : <p className="rounded-lg bg-bg p-2 text-xs">Add POSTMARK_INBOUND_TOKEN first; the full address will appear here.</p>}
              </div>
              Tick &ldquo;Include raw email content&rdquo; off; it isn&apos;t needed.
            </li>
            <li>At your email provider (Google Workspace, Microsoft 365, GoDaddy…), forward the address above to the inbound address Postmark gives you (it ends in @inbound.postmarkapp.com). Or use Postmark&apos;s inbound domain forwarding for a dedicated address.</li>
          </ol>
        </details>
      </section>
    </div>
  );
}
