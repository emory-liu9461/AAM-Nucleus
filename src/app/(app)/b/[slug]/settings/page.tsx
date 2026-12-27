import { setRecurringOffered } from "@/app/recurring-actions";
import { sendTestAlert, setBusinessArchived, updateAlertSettings, updateBusiness, updateReviewSettings, updateTaxSettings } from "@/app/actions";
import { updateReferralSettings } from "@/app/referral-actions";
import { saveMarketingSettings } from "@/app/marketing-actions";
import { AUTOMATIONS, DEFAULT_FOLLOW_UPS, DEFAULT_REFERRAL_NUDGE, defaultWinback, marketingSettings } from "@/lib/marketing";
import { DEFAULT_REFERRAL_MESSAGE, referralSettings } from "@/lib/referrals";
import { BusinessFields } from "@/components/BusinessForm";
import { ActionForm } from "@/components/ActionForm";
import { ALERT_KINDS, alertSettings } from "@/lib/alerts";
import { DEFAULT_REVIEW_MESSAGE, pageReviewsUrl, reviewSettings } from "@/lib/reviews";
import { requireBusinessPage } from "@/lib/session";
import { appBase, prettyPhone } from "@/lib/twilio";
import { headers } from "next/headers";
import { disconnectStripe, savePaymentSettings } from "@/app/payment-actions";
import { CopyField } from "@/components/CopyField";
import { stripeKey, stripeWebhookSecret } from "@/lib/stripe";
import { saveQuoteSettings } from "@/app/quote-actions";
import { saveWalkSetup } from "@/app/walk-actions";
import { WalkSetupEditor } from "@/components/WalkSetupEditor";
import { WALK_KINDS, walkthrough } from "@/lib/job-scope";
import { PAYMENT_PRESETS } from "@/lib/quote-math";
import { quoteSettings } from "@/lib/quotes";
import { connectMetaPage, disconnectMeta, forgetMetaToken, saveMetaToken } from "@/app/meta-actions";
import { listPages, metaSettings, metaUserToken, type PageOption } from "@/lib/meta";
import { connectBuffer, disconnectBuffer, planPostsNow, saveBufferSettings } from "@/app/buffer-actions";
import { bufferKey, bufferSettings, serviceLabel } from "@/lib/buffer";
import { plannerAvailable } from "@/lib/post-agent";

// Common sales tax on contractor services by province (combined rate). Confirm with your accountant.
const TAX_PRESETS: [string, string][] = [
  ["HST|13", "Ontario: HST 13%"],
  ["HST|15", "New Brunswick, Newfoundland & Labrador, PEI: HST 15%"],
  ["HST|14", "Nova Scotia: HST 14%"],
  ["GST|5", "Alberta, BC*, Saskatchewan*, Manitoba*, territories: GST 5%"],
  ["GST + QST|14.975", "Quebec: GST 5% + QST 9.975%"],
  ["GST + PST|12", "BC with PST 7% (only if PST applies to your work)"],
  ["GST + PST|11", "Saskatchewan with PST 6% (only if PST applies)"],
  ["GST + RST|12", "Manitoba with RST 7% (only if RST applies)"],
  ["custom", "Custom (enter below)"],
];

export default async function SettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { business: b } = await requireBusinessPage(slug, "manage_business");
  const walk = walkthrough(b);
  const alerts = await alertSettings(b);
  const reviews = reviewSettings(b);
  const referrals = referralSettings(b);
  const mk = marketingSettings(b);
  const presetValue = b.taxLabel && b.taxRate ? `${b.taxLabel}|${Number(b.taxRate)}` : "";
  const preset = TAX_PRESETS.some(([v]) => v === presetValue) ? presetValue : b.taxRate ? "custom" : "";
  const ps = b.paymentSettings ?? {};
  const key = stripeKey(b);
  const hookUrl = `${appBase(await headers())}/api/stripe/webhook/${b.id}`;
  const qs = quoteSettings(b);
  const ms = metaSettings(b);
  const metaToken = await metaUserToken();
  let pages: PageOption[] = [];
  let pagesError = "";
  if (metaToken) {
    try {
      pages = await listPages(metaToken);
    } catch (e) {
      pagesError = e instanceof Error ? e.message : "Couldn't reach Facebook.";
    }
  }
  const metaHook = `${appBase(await headers())}/api/meta/webhook`;
  const bs = bufferSettings(b);
  const bufferOn = Boolean(bufferKey(b) && bs.organizationId);

  return (
    <div className="max-w-2xl space-y-6">
      <ActionForm action={updateBusiness.bind(null, b.slug)} submit="Save changes" className="card grid gap-3 sm:grid-cols-2">
        <p className="rounded-lg bg-bg p-3 text-xs text-muted sm:col-span-2">
          Name, phone, email, brand color and trade are used on this business&apos;s website too. Saved changes appear there within about a minute.
        </p>
        <BusinessFields business={b} />
      </ActionForm>

      <section className="card space-y-3">
        <div>
          <div className="card-title mb-1">Alerts</div>
          <p className="text-sm text-muted">Get a text and an email the moment something needs you. Answering a new lead within minutes is one of the biggest factors in winning the job.</p>
        </div>
        <ActionForm action={updateAlertSettings.bind(null, b.slug)} submit="Save alerts" className="grid gap-3 sm:grid-cols-2">
          <label className="field">Text these phones (one per line)
            <textarea className="input" name="phones" rows={2} defaultValue={alerts.phones.map(prettyPhone).join("\n")} placeholder="(613) 555-0199" />
            <span className="font-normal">Sent from this business&apos;s Twilio number.</span>
          </label>
          <label className="field">Email these addresses (one per line)
            <textarea className="input" name="emails" rows={2} defaultValue={alerts.emails.join("\n")} />
            <span className="font-normal">Starts with the business owners&apos; logins.</span>
          </label>
          <fieldset className="space-y-1.5 text-sm sm:col-span-2">
            {ALERT_KINDS.map(([k, text]) => (
              <label key={k} className="flex items-center gap-2"><input type="checkbox" name={k} defaultChecked={alerts[k]} /> {text}</label>
            ))}
          </fieldset>
        </ActionForm>
        <ActionForm action={sendTestAlert.bind(null, b.slug)} submit="Send test alert" pendingText="Sending…" className="flex flex-wrap items-center gap-2"><span /></ActionForm>
      </section>

      <section className="card space-y-3" id="recurring-setting">
        <div>
          <div className="card-title mb-1">Recurring service</div>
          <p className="text-sm text-muted">For work that repeats: weekly or bi-weekly cleaning, lawn care, pool service. When on, each job gets a <strong>Recurring service</strong> box: pick how often, the time and the price per visit, and Nucleus keeps the next 8 weeks on the schedule, sends the crew their visits, and invoices after each visit or monthly. The website chat also tells customers you offer regular service.</p>
        </div>
        <ActionForm action={setRecurringOffered.bind(null, b.slug)} submit="Save">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="recurring" defaultChecked={Boolean(b.workflowSettings?.recurring)} data-recurring-toggle /> This business offers recurring service (weekly, every 2 weeks or every 4 weeks)</label>
        </ActionForm>
      </section>

      <section className="card space-y-3" id="reviews">
        <div>
          <div className="card-title mb-1">Review requests</div>
          <p className="text-sm text-muted">When a job is marked <strong>Completed</strong>, the completed message asks the customer for a review. With review links, it takes them to Google and/or Facebook (with both, they pick one); without any, they rate you (1–5 stars and a comment) on your own review page, and you get an alert with what they said. Turn on the separate request below to send it on its own (with one reminder) when the completed message is off. You can also send one from any completed job.</p>
        </div>
        <ActionForm action={updateReviewSettings.bind(null, b.slug)} submit="Save review requests" className="grid gap-3">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={reviews.enabled} /> Ask for a review automatically when a job is completed</label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="field">Google review link
              <input className="input" name="link" defaultValue={reviews.link} placeholder="https://g.page/r/XXXXXXXX/review" data-review-google />
              <span className="font-normal">In your Google Business Profile, choose &ldquo;Ask for reviews&rdquo; and copy the link.</span>
            </label>
            <label className="field">Facebook review link
              <input className="input" name="facebookLink" defaultValue={b.reviewSettings?.facebookLink ?? ""} placeholder={pageReviewsUrl(b) || "https://www.facebook.com/YourPage/reviews"} data-review-facebook />
              <span className="font-normal">{pageReviewsUrl(b) ? "Leave empty to use your connected Facebook Page's reviews." : "Your Facebook Page's address followed by /reviews. (Turn on Recommendations on the Page first.)"}</span>
            </label>
          </div>
          <p className="text-xs text-muted" data-review-sites-note>{reviews.sites.length === 2 ? "Customers choose Google or Facebook (or both) on a page with a button for each." : reviews.sites.length === 1 ? `Customers go straight to ${reviews.sites[0].label}.` : "No review site yet: customers rate you on your own review page."}</p>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" name="sms" defaultChecked={reviews.sms} /> Send by text</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="email" defaultChecked={reviews.email} /> Send by email</label>
            <label className="flex items-center gap-2">Reminder after <input className="input w-16 py-1" name="reminderDays" type="number" min={0} max={30} defaultValue={reviews.reminderDays} /> days (0 = none)</label>
          </div>
          <label className="field">Message ({"{name}"}, {"{business}"} and {"{link}"} are filled in)
            <textarea className="input" name="message" rows={3} maxLength={400} defaultValue={b.reviewSettings?.message ?? ""} placeholder={DEFAULT_REVIEW_MESSAGE} />
            <span className="font-normal">Texts end with &ldquo;Reply STOP to opt out.&rdquo; Customers who opted out aren&apos;t texted.</span>
          </label>
        </ActionForm>
      </section>

      <section className="card space-y-3" id="referrals">
        <div>
          <div className="card-title mb-1">Referral rewards</div>
          <p className="text-sm text-muted">Each customer gets their own link to your quote request form (it&apos;s in the job completed message and on their customer page). When someone they refer becomes a job, they&apos;re thanked by text and email and get the discount on their next job: it comes off their next quote automatically and is used when they accept it. You can also mark who referred a request on the request&apos;s page.</p>
          {!b.formEnabled && <p className="mt-1 text-sm text-bad">The quote request form is off (Website), so referral links won&apos;t work until it&apos;s on.</p>}
        </div>
        <ActionForm action={updateReferralSettings.bind(null, b.slug)} submit="Save referral rewards" className="grid gap-3 sm:grid-cols-3">
          <label className="flex items-center gap-2 text-sm sm:col-span-3"><input type="checkbox" name="enabled" defaultChecked={referrals.enabled} data-referrals-enabled /> Reward customers who refer someone</label>
          <label className="field">Discount
            <select className="input" name="kind" defaultValue={referrals.kind}><option value="percent">% off the next job</option><option value="amount">$ off the next job</option></select>
          </label>
          <label className="field">Amount<input className="input" name="value" inputMode="decimal" defaultValue={referrals.value} data-referral-value /></label>
          <label className="field sm:col-span-3">Thank-you message ({"{name}"}, {"{business}"}, {"{referred}"} and {"{reward}"} are filled in)
            <textarea className="input" name="message" rows={3} maxLength={400} defaultValue={b.referralSettings?.message ?? ""} placeholder={DEFAULT_REFERRAL_MESSAGE} />
          </label>
        </ActionForm>
      </section>

      <section className="card space-y-3" id="marketing">
        <div>
          <div className="card-title mb-1">Marketing autopilot</div>
          <p className="text-sm text-muted">Runs once a day. Posts are only drafted: nothing goes on Facebook or Instagram until you approve it under Posts. Messages to customers are off until you tick them, and only follow up on jobs, quotes and reviews from after you turn this on. Offers go by text, which ends with &ldquo;Reply STOP to opt out&rdquo;; customers who opted out aren&apos;t texted. Alerts go to your alert list (Alerts above).</p>
        </div>
        <ActionForm action={saveMarketingSettings.bind(null, b.slug)} submit="Save marketing autopilot" className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            {AUTOMATIONS.map((a, i) => (
              <label key={a.key} className="flex items-start gap-2 rounded-lg border border-line p-2.5 text-sm" data-automation={a.key}>
                <input type="checkbox" name={a.key} defaultChecked={mk[a.key]} className="mt-0.5" />
                <span><span className="font-semibold">{i + 1}. {a.title}</span>{a.customer && <span className="ml-1 rounded bg-amber-500/15 px-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">messages customers</span>}<span className="block text-xs text-muted">{a.what}</span></span>
              </label>
            ))}
          </div>
          <details className="text-sm">
            <summary className="cursor-pointer font-medium text-accent">Edit the messages</summary>
            <div className="mt-2 grid gap-3">
              <label className="field">Referral reminder ({"{name}"}, {"{business}"}, {"{referral_link}"}, {"{reward}"})
                <textarea className="input" name="referralMessage" rows={3} maxLength={600} defaultValue={mk.referralMessage} />
              </label>
              {[0, 1, 2].map((k) => (
                <label key={k} className="field">Quote follow-up {k + 1}: {["day 3, text", "day 10, email", "day 30, text"][k]} ({"{name}"}, {"{quote}"}, {"{link}"}, {"{total}"})
                  <textarea className="input" name={`followUp${k}`} rows={k === 1 ? 5 : 3} maxLength={1200} defaultValue={mk.followUpMessages[k]} placeholder={DEFAULT_FOLLOW_UPS[k]} />
                </label>
              ))}
              <label className="field">Win-back ({"{name}"}, {"{business}"}, {"{job}"}, {"{link}"}: your request form)
                <textarea className="input" name="winbackMessage" rows={3} maxLength={600} defaultValue={mk.winbackMessage} placeholder={defaultWinback(b.trade)} />
              </label>
              <p className="text-xs text-muted">Leave a message as it is to keep the default ({DEFAULT_REFERRAL_NUDGE.length} characters is about one text). Keep &ldquo;Reply STOP to opt out&rdquo; on offers.</p>
            </div>
          </details>
        </ActionForm>
      </section>

      <section className="card space-y-3" id="walkthrough">
        <div>
          <div className="card-title mb-1">Walkthrough and job description</div>
          <p className="text-sm text-muted">What whoever walks the job (you, a worker or a third-party provider) asks and measures in each area, before quoting. Measurements marked &ldquo;Quote line&rdquo; become quote lines: labour hours and materials from your rates per unit, scaled by adjusters on condition answers (&ldquo;Major repairs ×1.4&rdquo;). Hours are priced at your cost per worker-hour and your margin is added, as on any quote. Questions marked &ldquo;Ask the customer up front&rdquo; are also on your quote form and asked by the AI assistant (website chat, texts, Facebook and Instagram); their answers, and what they say in messages and voicemails, start the job description before anyone visits.{!b.walkSetup?.templates && <> Starting from the {b.trade.toLowerCase()} presets: the rates are rough starting estimates, so set your own.</>}</p>
        </div>
        <ActionForm action={saveWalkSetup.bind(null, b.slug)} submit="Save walkthrough" className="grid gap-3">
          <WalkSetupEditor initial={walk} kinds={WALK_KINDS} />
          {b.walkSetup && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="reset" /> Go back to the {b.trade.toLowerCase()} presets</label>}
        </ActionForm>
      </section>

      <section className="card space-y-3" id="quotes">
        <div>
          <div className="card-title mb-1">Quotes</div>
          <p className="text-sm text-muted">Defaults for new quotes (on each lead). An owner or manager approves every quote before it goes to the customer.</p>
        </div>
        <ActionForm action={saveQuoteSettings.bind(null, b.slug)} submit="Save quote defaults" className="grid gap-3 sm:grid-cols-3">
          <label className="field">Worker cost per hour ($)<input className="input" name="hourlyCost" type="number" min={0} step={0.5} defaultValue={qs.hourlyCost} /><span className="font-normal">What an hour of a worker costs you (wage + burden).</span></label>
          <label className="field sm:col-span-3">Starting location (your shop or yard)<input className="input" name="startAddress" maxLength={300} defaultValue={qs.startAddress} placeholder="123 Main St, Springfield" data-start-address /><span className="font-normal">{qs.startAddress && qs.startLat == null ? "⚠️ Not found on the map yet: try the full street address with the town. " : qs.startLat != null ? "📍 Found on the map. " : ""}Quotes work out the km and driving time from here to the customer&apos;s address. Addresses are looked up with OpenStreetMap.</span></label>
          <label className="field">Vehicle cost per km, not counting fuel ($)<input className="input" name="perKm" type="number" min={0} step={0.01} defaultValue={qs.perKm} /><span className="font-normal">Wear, tires, insurance and payments per km driven.</span></label>
          <label className="field">Fuel use (litres per 100 km)<input className="input" name="fuelUse" type="number" min={0} max={100} step={0.1} defaultValue={qs.fuelUse} /><span className="font-normal">About 13 for a work van, 15–18 for a pickup with a trailer.</span></label>
          <label className="field">Fuel price ($ per litre)<input className="input" name="fuelPrice" type="number" min={0} max={20} step={0.01} defaultValue={qs.fuelPrice} /></label>
          <label className="field">Usual drive to a job (minutes each way)<input className="input" name="travelMinutes" type="number" min={0} step={5} defaultValue={qs.travelMinutes} /><span className="font-normal">Used when a quote has no address to measure.</span></label>
          <label className="field">Payment schedule for new quotes
            <select className="input" name="paymentPreset" defaultValue={PAYMENT_PRESETS.find(([, p]) => JSON.stringify(p.stages.map((x) => [x.percent, x.when])) === JSON.stringify(qs.paymentPlan.stages.map((x) => [x.percent, x.when])))?.[0]}>
              {PAYMENT_PRESETS.map(([name]) => <option key={name}>{name}</option>)}
            </select>
            <span className="font-normal">Each quote can change it. Customers see each payment and the ways to pay (Settings → Payments).</span>
          </label>
          <label className="field">Default profit margin (%)<input className="input" name="marginPercent" type="number" min={0} max={90} step={1} defaultValue={qs.marginPercent} /><span className="font-normal">Share of the price that&apos;s profit.</span></label>
          <label className="field">Quotes valid for (days)<input className="input" name="validDays" type="number" min={1} max={365} defaultValue={qs.validDays} /></label>
          <label className="field sm:col-span-3">Materials price list: one per line, <span className="font-mono">Item | unit | cost per unit</span>
            <textarea className="input font-normal" name="materials" rows={Math.max(6, (qs.materials?.length ?? 0) + 1)} defaultValue={(qs.materials ?? []).map((m) => `${m.name} | ${m.unit} | ${m.unitCost}`).join("\n")} />
            <span className="font-normal">Suggested in the quote builder as you type. Clear it to go back to the {b.trade.toLowerCase()} defaults.</span>
          </label>
          <label className="field sm:col-span-3">Terms (shown at the bottom of every quote)<textarea className="input font-normal" name="terms" rows={3} defaultValue={qs.terms} /></label>
        </ActionForm>
      </section>

      <section className="card space-y-3" id="meta">
        <div>
          <div className="card-title mb-1">Facebook &amp; Instagram</div>
          <p className="text-sm text-muted">Publish from Social posts straight to this business&apos;s Facebook Page and Instagram, and get their Messenger and Instagram messages in Messages.</p>
        </div>
        {ms.pageId ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-good/10 p-3 text-sm">
            <span>✓ Connected to <strong>{ms.pageName}</strong>{ms.igUsername ? <> and Instagram <strong>@{ms.igUsername}</strong></> : " (no Instagram account linked to this Page)"}{ms.messages ? " · messages on" : ""}{ms.aiReplies ? " · AI replies" : ""}</span>
            <form action={disconnectMeta.bind(null, b.slug)}><button className="text-xs text-muted hover:text-bad">Disconnect</button></form>
          </div>
        ) : null}
        {!metaToken ? (
          <ActionForm action={saveMetaToken.bind(null, b.slug)} submit="Save token" className="space-y-3">
            <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
              <li>In <a className="text-accent hover:underline" href="https://business.facebook.com/settings" target="_blank" rel="noreferrer">Meta Business settings</a>, make sure your Pages (and their Instagram accounts) are in your business portfolio.</li>
              <li>Create an app at <a className="text-accent hover:underline" href="https://developers.facebook.com/apps" target="_blank" rel="noreferrer">developers.facebook.com</a> (type: Business) and add it to the portfolio.</li>
              <li>Business settings → Users → <strong>System users</strong> → Add (Admin) → Assign assets: your Pages (full control) → <strong>Generate token</strong> for your app with: pages_show_list, pages_manage_posts, pages_read_engagement, pages_read_user_content (Page reviews for your website), read_insights, pages_manage_metadata, pages_messaging, instagram_basic, instagram_content_publish, instagram_manage_messages, instagram_manage_comments, instagram_manage_insights. Choose &quot;Never&quot; for expiry.</li>
              <li>Paste the token here. It&apos;s stored encrypted and shared by all your businesses.</li>
            </ol>
            <label className="field">Access token<input className="input font-mono" name="token" type="password" autoComplete="off" placeholder="EAAG…" /></label>
          </ActionForm>
        ) : (
          <>
            {pagesError && <p className="rounded-lg bg-bad/10 p-3 text-sm">{pagesError}</p>}
            {pages.length > 0 && (
              <ActionForm action={connectMetaPage.bind(null, b.slug)} submit={ms.pageId ? "Update" : "Connect"} className="space-y-3">
                <fieldset className="space-y-1.5 text-sm">
                  <legend className="mb-1 font-medium">Which Page is {b.name}?</legend>
                  {pages.map((p) => (
                    <label key={p.id} className="flex items-center gap-2">
                      <input type="radio" name="pageId" value={p.id} defaultChecked={p.id === ms.pageId} required />
                      <span>{p.name}{p.igUsername ? <span className="text-muted"> · Instagram @{p.igUsername}</span> : <span className="text-muted"> · no Instagram linked</span>}</span>
                    </label>
                  ))}
                </fieldset>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="messages" defaultChecked={ms.pageId ? Boolean(ms.messages) : true} /> Show Facebook and Instagram messages in Messages</label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="aiReplies" defaultChecked={Boolean(ms.aiReplies)} /> Let the AI assistant answer them (like texts; replying yourself pauses it)</label>
              </ActionForm>
            )}
            <details className="text-sm">
              <summary className="cursor-pointer text-muted">Messages setup (once, in your Meta app) and token</summary>
              <div className="mt-2 space-y-2 text-muted">
                <p>In your app → Webhooks: subscribe the <strong>Page</strong> object (field: messages) and the <strong>Instagram</strong> object (field: messages) with this callback URL, and the verify token you set as <code>META_VERIFY_TOKEN</code> in Vercel. Also set <code>META_APP_SECRET</code> (App settings → Basic → App secret).</p>
                <CopyField value={metaHook} />
                <p>{process.env.META_APP_SECRET ? "✓ META_APP_SECRET is set." : "✗ META_APP_SECRET isn't set yet."} {process.env.META_VERIFY_TOKEN ? "✓ META_VERIFY_TOKEN is set." : "✗ META_VERIFY_TOKEN isn't set yet."}</p>
                <form action={forgetMetaToken.bind(null, b.slug)}><button className="text-xs hover:text-bad">Remove the saved token (to paste a new one)</button></form>
              </div>
            </details>
          </>
        )}
      </section>

      <section className="card space-y-3" id="buffer">
        <div>
          <div className="card-title mb-1">Buffer and the weekly post planner</div>
          <p className="text-sm text-muted">Send approved posts to your <a className="text-accent hover:underline" href="https://buffer.com" target="_blank" rel="noreferrer">Buffer</a> queue (Facebook, Instagram, TikTok, Google Business and more, at Buffer&apos;s best times). Once a week Claude plans posts: it drafts posts from finished jobs for you to approve here, and saves short-video ideas (shot list, caption, sound) to Buffer&apos;s Ideas board for the crew to film. Nothing is published until you approve it.</p>
        </div>
        {!bufferOn ? (
          <ActionForm action={connectBuffer.bind(null, b.slug)} submit="Connect Buffer" pendingText="Checking…" className="space-y-3">
            <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
              <li>In Buffer, connect this business&apos;s Facebook Page, Instagram, TikTok or Google Business Profile.</li>
              <li>Open <a className="text-accent hover:underline" href="https://publish.buffer.com/settings/api" target="_blank" rel="noreferrer">publish.buffer.com/settings/api</a> and press <strong>+ Generate API Key</strong>.</li>
              <li>Paste it here. It&apos;s stored encrypted and only used for this business.</li>
            </ol>
            <label className="field">Buffer API key<input className="input font-mono" name="apiKey" type="password" autoComplete="off" /></label>
          </ActionForm>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-good/10 p-3 text-sm">
              <span>✓ Connected to Buffer: <strong>{bs.organizationName}</strong></span>
              <form action={disconnectBuffer.bind(null, b.slug)}><button className="text-xs text-muted hover:text-bad">Disconnect</button></form>
            </div>
            <ActionForm action={saveBufferSettings.bind(null, b.slug)} submit="Save Buffer settings" className="space-y-3">
              <fieldset className="space-y-1.5 text-sm">
                <legend className="mb-1 font-medium">Send approved posts to</legend>
                {(bs.channels ?? []).length === 0 && <p className="text-muted">No channels in Buffer yet. Connect one there, then press Save to refresh.</p>}
                {(bs.channels ?? []).map((c) => (
                  <label key={c.id} className="flex items-center gap-2" data-buffer-channel={c.service}>
                    <input type="checkbox" name="channel" value={c.id} defaultChecked={bs.channelIds?.includes(c.id)} />
                    <span>{c.name} <span className="text-muted">· {serviceLabel(c.service)}</span></span>
                  </label>
                ))}
              </fieldset>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="weekly" defaultChecked={Boolean(bs.weekly)} disabled={!plannerAvailable()} /> Plan posts with Claude every week</label>
              <label className="field max-w-48">Posts to plan each week<input className="input" name="perWeek" type="number" min={1} max={7} defaultValue={bs.perWeek ?? 3} /></label>
              {!plannerAvailable() && <p className="text-xs text-muted">The planner needs Claude: set ANTHROPIC_API_KEY in Vercel.</p>}
            </ActionForm>
            {plannerAvailable() && (
              <ActionForm action={planPostsNow.bind(null, b.slug)} submit="Plan this week's posts now" pendingText="Claude is planning… (about a minute)" buttonClassName="btn-ghost" className="space-y-2">
                {bs.lastRunAt && (
                  <div className="rounded-lg bg-bg p-3 text-sm" data-last-plan>
                    <div className="text-xs text-muted">Last plan: {new Date(bs.lastRunAt).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" })}</div>
                    <p className="whitespace-pre-line">{bs.lastSummary}</p>
                  </div>
                )}
              </ActionForm>
            )}
          </>
        )}
      </section>

      <section className="card space-y-3" id="payments">
        <div>
          <div className="card-title mb-1">Payments and payment instructions</div>
          <p className="text-sm text-muted">Every invoice gets a payment page for the customer. Connect this business&apos;s own Stripe account to take cards (money goes straight to that account, minus Stripe&apos;s fee), and add e-Transfer details.</p>
        </div>
        <div className={`rounded-lg p-3 text-sm ${key ? "bg-good/10" : "bg-bg"}`}>
          {key ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>✓ Card payments on: Stripe account <strong>{ps.stripeAccount}</strong>{key.includes("_test_") ? " (test mode)" : ""}{stripeWebhookSecret(b) ? "" : " · add the webhook secret below so payments always get recorded"}</span>
              <form action={disconnectStripe.bind(null, b.slug)}><button className="text-xs text-muted hover:text-bad">Disconnect</button></form>
            </div>
          ) : (
            <span>Card payments are off. Customers can still see their invoice and your e-Transfer details.</span>
          )}
        </div>
        <ActionForm action={savePaymentSettings.bind(null, b.slug)} submit="Save payments" className="grid gap-3 sm:grid-cols-2">
          <label className="field sm:col-span-2">Stripe secret key
            <input className="input font-mono" name="stripeKey" type="password" autoComplete="off" placeholder={key ? "Saved. Paste a new key to replace it." : "sk_live_…"} />
            <span className="font-normal">Stripe Dashboard → Developers → API keys → Secret key (or a restricted key with Checkout Sessions write access). It&apos;s stored encrypted and never shown again.</span>
          </label>
          <div className="field sm:col-span-2">Webhook address (add in Stripe)
            <CopyField value={hookUrl} />
            <span className="font-normal">Stripe Dashboard → Developers → Webhooks → Add endpoint: paste this address and choose the events <code>checkout.session.completed</code> and <code>checkout.session.async_payment_succeeded</code>. Then copy its signing secret below.</span>
          </div>
          <label className="field sm:col-span-2">Webhook signing secret
            <input className="input font-mono" name="stripeWebhookSecret" type="password" autoComplete="off" placeholder={stripeWebhookSecret(b) ? "Saved. Paste a new one to replace it." : "whsec_…"} />
          </label>
          <label className="field">e-Transfer email<input className="input" name="etransferEmail" type="email" defaultValue={ps.etransferEmail ?? ""} placeholder="payments@yourcompany.ca" /></label>
          <label className="field">e-Transfer note (optional)<input className="input" name="etransferNote" defaultValue={ps.etransferNote ?? ""} placeholder="Autodeposit is on, no security question needed." /></label>
          <p className="text-sm font-semibold sm:col-span-2">Payment instructions on invoices <span className="font-normal text-muted">(each way you fill in is shown on the customer&apos;s invoice; leave blank to hide it)</span></p>
          <label className="field">Cheques payable to<input className="input" name="chequePayableTo" defaultValue={ps.chequePayableTo ?? ""} placeholder={b.name} /></label>
          <label className="field">Mail cheques to (optional)<input className="input" name="chequeAddress" defaultValue={ps.chequeAddress ?? ""} placeholder="123 Main St, Oshawa ON L1H 1A1" /></label>
          <label className="field sm:col-span-2">Cash<input className="input" name="cashNote" defaultValue={ps.cashNote ?? ""} placeholder="Cash accepted in person when the job is done. You'll get a receipt." /></label>
          <label className="field sm:col-span-2">Other instructions or terms (optional)
            <textarea className="input min-h-20" name="instructions" defaultValue={ps.instructions ?? ""} placeholder="Payment is due by the date on the invoice. Questions? Call or text us anytime." />
          </label>
        </ActionForm>
      </section>

      <section className="card space-y-3">
        <div>
          <div className="card-title mb-1">Sales tax</div>
          <p className="text-sm text-muted">Added to new invoices. Amounts are shown in Canadian dollars. Confirm the right tax for your work with your accountant.</p>
        </div>
        <ActionForm action={updateTaxSettings.bind(null, b.slug)} submit="Save tax" className="grid gap-3 sm:grid-cols-3">
          <label className="field sm:col-span-3">Province
            <select className="input" name="preset" defaultValue={preset}>
              <option value="">No tax</option>
              {TAX_PRESETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="field">Tax name (custom)<input className="input" name="taxLabel" defaultValue={b.taxLabel ?? ""} placeholder="HST" /></label>
          <label className="field">Rate % (custom)<input className="input" name="taxRate" inputMode="decimal" defaultValue={b.taxRate ?? ""} placeholder="13" /></label>
        </ActionForm>
      </section>

      <div className="card">
        <div className="card-title">{b.archived ? "Restore business" : "Archive business"}</div>
        <p className="mb-3 text-sm text-muted">
          {b.archived
            ? "Bring this business back into the sidebar and combined dashboard."
            : "Hides this business from the sidebar and combined totals. Its data is kept."}
        </p>
        <form action={setBusinessArchived.bind(null, b.slug, !b.archived)}>
          <button className="btn-ghost">{b.archived ? "Restore" : "Archive"}</button>
        </form>
      </div>
    </div>
  );
}
