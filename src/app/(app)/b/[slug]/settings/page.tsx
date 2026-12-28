import { OpenHash } from "@/components/OpenHash";
import { addTestCustomer, removeTestCustomersAction, saveTestSettings } from "@/app/test-actions";
import { testCustomerCount, testSettings } from "@/lib/test-mode";
import { financingSettings } from "@/lib/quote-options";
import Link from "next/link";
import { setRecurringOffered } from "@/app/recurring-actions";
import { sendTestAlert, setBusinessArchived, updateAlertSettings, updateBusiness, updateReviewSettings, updateTaxSettings } from "@/app/actions";
import { updateReferralSettings } from "@/app/referral-actions";
import { saveMarketingSettings } from "@/app/marketing-actions";
import { AUTOMATIONS, DEFAULT_FOLLOW_UPS, DEFAULT_REFERRAL_NUDGE, defaultWinback, marketingSettings } from "@/lib/marketing";
import { DEFAULT_REFERRAL_MESSAGE, referralSettings } from "@/lib/referrals";
import { BusinessFields } from "@/components/BusinessForm";
import { ActionForm } from "@/components/ActionForm";
import { ALERT_KINDS, alertSettings } from "@/lib/alerts";
import { saveFlowSettings, sendBriefNow, checkWeatherNow } from "@/app/flow-actions";
import { flowSettings } from "@/lib/flow-daily";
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
  const flow = flowSettings(b);
  const reviews = reviewSettings(b);
  const referrals = referralSettings(b);
  const mk = marketingSettings(b);
  const presetValue = b.taxLabel && b.taxRate ? `${b.taxLabel}|${Number(b.taxRate)}` : "";
  const preset = TAX_PRESETS.some(([v]) => v === presetValue) ? presetValue : b.taxRate ? "custom" : "";
  const ps = b.paymentSettings ?? {};
  const key = stripeKey(b);
  const hookUrl = `${appBase(await headers())}/api/stripe/webhook/${b.id}`;
  const qs = quoteSettings(b);
  const fin = financingSettings(b);
  const test = testSettings(b);
  const testCount = await testCustomerCount(b.id);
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
      <OpenHash />
      <p className="rounded-lg border border-line bg-bg p-3 text-sm text-muted" data-moved>
        Looking for something? Review requests, referral rewards and the marketing autopilot are under{" "}
        <Link className="text-accent hover:underline" href={`/b/${b.slug}/social/marketing`}>Social → Marketing</Link>; Facebook, Instagram, Google and Buffer under{" "}
        <Link className="text-accent hover:underline" href={`/b/${b.slug}/social/connections`}>Social → Connections</Link>; phone and email under{" "}
        <Link className="text-accent hover:underline" href={`/b/${b.slug}/inbox/settings`}>Inbox → Phone &amp; email</Link>.
      </p>
      <ActionForm action={updateBusiness.bind(null, b.slug)} submit="Save changes" className="card grid gap-3 sm:grid-cols-2">
        <p className="rounded-lg bg-bg p-3 text-xs text-muted sm:col-span-2">
          Name, phone, email, brand color and trade are used on this business&apos;s website too. Saved changes appear there within about a minute.
        </p>
        <BusinessFields business={b} />
      </ActionForm>

      <details className="card group space-y-3" data-fold>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden"><span className="card-title mb-0">Alerts</span><span className="text-muted transition-transform group-open:rotate-90" aria-hidden>›</span></summary>
        <div>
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
        <div className="space-y-2 rounded-lg border border-line p-3" id="brief" data-brief-settings>
          <div className="text-sm font-medium">Morning brief and weather</div>
          <ActionForm action={saveFlowSettings.bind(null, b.slug)} submit="Save" className="space-y-1.5 text-sm" buttonClassName="btn-ghost text-xs">
            <label className="flex items-start gap-2"><input type="checkbox" name="brief" defaultChecked={!flow.brief?.off} className="mt-1" /> <span>Email a <strong>morning brief</strong> to the addresses above from 6 a.m.: today&apos;s bookings and crew, what&apos;s waiting for you, overdue money and weather warnings.</span></label>
            <label className="flex items-start gap-2"><input type="checkbox" name="briefSms" defaultChecked={Boolean(flow.brief?.sms)} className="mt-1" /> <span>Also text a one-line version to the phones above (one short text a day each).</span></label>
            <label className="flex items-start gap-2"><input type="checkbox" name="weather" defaultChecked={!flow.weather?.off} className="mt-1" /> <span><strong>Weather check</strong>: every morning, look at the forecast for outdoor jobs working in the next 3 days and warn about rain, cold (under 10°C for exterior painting) or strong wind.</span></label>
          </ActionForm>
          <div className="flex flex-wrap gap-2">
            <ActionForm action={sendBriefNow.bind(null, b.slug)} submit="Send today's brief now" pendingText="Sending…" className="flex items-center gap-2" buttonClassName="btn-ghost text-xs"><span /></ActionForm>
            <ActionForm action={checkWeatherNow.bind(null, b.slug)} submit="Check the weather now" pendingText="Checking…" className="flex items-center gap-2" buttonClassName="btn-ghost text-xs"><span /></ActionForm>
          </div>
        </div>
      </details>

      <details className="card group space-y-3" id="testing" data-fold data-testing>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden"><span className="card-title mb-0">Testing{test.on && <span className="pill ml-2 bg-warn/15 text-warn">Test mode on</span>}</span><span className="text-muted transition-transform group-open:rotate-90" aria-hidden>›</span></summary>
        <p className="text-sm text-muted">Try every step a customer sees (the quote, accepting it, booking, the invoice, the review request) without bothering real customers or skewing your numbers.</p>
        <ActionForm action={saveTestSettings.bind(null, b.slug)} submit="Save test mode" className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-2">
          <label className="flex items-start gap-2 text-sm sm:col-span-2"><input type="checkbox" name="on" defaultChecked={test.on} className="mt-1" data-test-mode /> <span><strong>Test mode</strong>: every email and text meant for a customer goes to you instead, marked &ldquo;[TEST for …]&rdquo; with who it was for. Alerts to your team are unchanged. Turn it off before real customers start contacting you.</span></label>
          <label className="field">Send test emails to<input className="input" name="email" type="email" defaultValue={b.testSettings?.email ?? ""} placeholder={b.email ?? "you@example.com"} /></label>
          <label className="field">Send test texts to<input className="input" name="phone" defaultValue={b.testSettings?.phone ? prettyPhone(b.testSettings.phone) : ""} placeholder={test.phone ? prettyPhone(test.phone) : "(416) 555-0199"} /></label>
        </ActionForm>
        <div className="space-y-2 rounded-lg border border-line p-3">
          <div className="text-sm font-medium">Add a test customer</div>
          <p className="text-xs text-muted">A pretend customer with your own email and phone, so you receive what a customer would. It&apos;s tagged TEST and left out of the dashboard and marketing numbers. You can also tick &ldquo;Test customer&rdquo; on any request, e.g. one you sent through your own website.</p>
          <ActionForm action={addTestCustomer.bind(null, b.slug)} submit="Add test customer" pendingText="Adding…" className="grid gap-2 sm:grid-cols-2">
            <label className="field">Name<input className="input" name="name" defaultValue="Test Customer" /></label>
            <label className="field">What they need<input className="input" name="title" placeholder={`Test ${b.trade.toLowerCase()} request`} /></label>
            <label className="field">Email<input className="input" name="email" type="email" placeholder={test.email || "you@example.com"} /></label>
            <label className="field">Phone<input className="input" name="phone" placeholder={test.phone ? prettyPhone(test.phone) : "(416) 555-0199"} /></label>
            <label className="field sm:col-span-2">Address <span className="font-normal text-muted">(optional, for travel and the map)</span><input className="input" name="address" /></label>
          </ActionForm>
        </div>
        {testCount > 0 && (
          <ActionForm action={removeTestCustomersAction.bind(null, b.slug)} submit={`Remove ${testCount} test customer${testCount === 1 ? "" : "s"}`} pendingText="Removing…" confirm="Delete every test customer with their quotes, jobs, invoices and payments?" buttonClassName="btn-ghost text-bad" className="flex items-center gap-2">
            <span className="text-xs text-muted">Deletes them with their quotes, jobs, invoices and payments.</span>
          </ActionForm>
        )}
      </details>

      <details className="card group space-y-3" id="recurring-setting" data-fold>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden"><span className="card-title mb-0">Recurring service</span><span className="text-muted transition-transform group-open:rotate-90" aria-hidden>›</span></summary>
        <div>
          <p className="text-sm text-muted">For work that repeats: weekly or bi-weekly cleaning, lawn care, pool service. When on, each job gets a <strong>Recurring service</strong> box: pick how often, the time and the price per visit, and Nucleus keeps the next 8 weeks on the schedule, sends the crew their visits, and invoices after each visit or monthly. The website chat also tells customers you offer regular service.</p>
        </div>
        <ActionForm action={setRecurringOffered.bind(null, b.slug)} submit="Save">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="recurring" defaultChecked={Boolean(b.workflowSettings?.recurring)} data-recurring-toggle /> This business offers recurring service (weekly, every 2 weeks or every 4 weeks)</label>
        </ActionForm>
      </details>


      <details className="card group space-y-3" id="walkthrough" data-fold>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden"><span className="card-title mb-0">Walkthrough and job description</span><span className="text-muted transition-transform group-open:rotate-90" aria-hidden>›</span></summary>
        <div>
          <p className="text-sm text-muted">What whoever walks the job (you, a worker or a third-party provider) asks and measures in each area, before quoting. Measurements marked &ldquo;Quote line&rdquo; become quote lines: labour hours and materials from your rates per unit, scaled by adjusters on condition answers (&ldquo;Major repairs ×1.4&rdquo;). Hours are priced at your cost per worker-hour and your margin is added, as on any quote. Questions marked &ldquo;Ask the customer up front&rdquo; are also on your quote form and asked by the AI assistant (website chat, texts, Facebook and Instagram); their answers, and what they say in messages and voicemails, start the job description before anyone visits.{!b.walkSetup?.templates && <> Starting from the {b.trade.toLowerCase()} presets: the rates are rough starting estimates, so set your own.</>}</p>
        </div>
        <ActionForm action={saveWalkSetup.bind(null, b.slug)} submit="Save walkthrough" className="grid gap-3">
          <WalkSetupEditor initial={walk} kinds={WALK_KINDS} />
          {b.walkSetup && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="reset" /> Go back to the {b.trade.toLowerCase()} presets</label>}
        </ActionForm>
      </details>

      <details className="card group space-y-3" id="quotes" data-fold>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden"><span className="card-title mb-0">Quotes</span><span className="text-muted transition-transform group-open:rotate-90" aria-hidden>›</span></summary>
        <div>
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
          <fieldset className="space-y-2 rounded-lg border border-line p-3 sm:col-span-3" data-financing>
            <legend className="px-1 text-sm font-semibold">Pay over time (financing)</legend>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="financingOn" defaultChecked={fin.on} className="mt-1" /> <span>Show customers an estimated monthly payment on quotes (&ldquo;or about $X/month&rdquo;). Only turn this on if you offer financing through a lender.</span></label>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="field">Interest rate (APR %)<input className="input" name="financingApr" type="number" min={0} max={40} step={0.01} defaultValue={fin.apr} /></label>
              <label className="field">Months<input className="input" name="financingMonths" type="number" min={1} max={240} step={1} defaultValue={fin.months} /></label>
              <label className="field">Only on quotes over ($)<input className="input" name="financingMin" type="number" min={0} step={100} defaultValue={fin.minTotal} /></label>
            </div>
            <label className="field">Fine print shown under the payment<input className="input" name="financingNote" maxLength={300} defaultValue={fin.note} /></label>
          </fieldset>
          <label className="flex items-start gap-2 text-sm sm:col-span-3"><input type="checkbox" name="autoDraft" defaultChecked={b.quoteSettings?.autoDraft !== false} className="mt-1" data-auto-draft /> <span><b>Draft the quote automatically</b> once a request has enough detail (the job description is marked ready, or a standard job the customer&apos;s answers cover). It waits for an owner or manager to check, approve and send it.</span></label>
          <label className="field sm:col-span-3">Terms (shown at the bottom of every quote)<textarea className="input font-normal" name="terms" rows={3} defaultValue={qs.terms} /></label>
        </ActionForm>
      </details>


      <details className="card group space-y-3" id="payments" data-fold>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden"><span className="card-title mb-0">Payments and payment instructions</span><span className="text-muted transition-transform group-open:rotate-90" aria-hidden>›</span></summary>
        <div>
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
      </details>

      <details className="card group space-y-3" data-fold>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden"><span className="card-title mb-0">Sales tax</span><span className="text-muted transition-transform group-open:rotate-90" aria-hidden>›</span></summary>
        <div>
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
      </details>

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
