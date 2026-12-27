import { OpenHash } from "@/components/OpenHash";
import { setRecurringOffered } from "@/app/recurring-actions";
import { sendTestAlert, setBusinessArchived, updateAlertSettings, updateBusiness, updateReviewSettings, updateTaxSettings } from "@/app/actions";
import { updateReferralSettings } from "@/app/referral-actions";
import { askPastCustomers, saveMarketingSettings } from "@/app/marketing-actions";
import { pastCustomersToAsk } from "@/lib/review-catchup";
import { AUTOMATIONS, DEFAULT_FOLLOW_UPS, DEFAULT_REVIVE, DEFAULT_REFERRAL_NUDGE, defaultWinback, marketingSettings } from "@/lib/marketing";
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


export const dynamic = "force-dynamic";

export default async function SocialMarketingPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { business: b } = await requireBusinessPage(slug, "manage_business");
  const walk = walkthrough(b);
  const alerts = await alertSettings(b);
  const reviews = reviewSettings(b);
  const referrals = referralSettings(b);
  const mk = marketingSettings(b);
  const toAsk = (await pastCustomersToAsk(b.id)).length;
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
      <OpenHash />
      <div>
        <h1 className="text-xl font-semibold">Marketing</h1>
        <p className="text-sm text-muted">Review requests, referral rewards and the marketing autopilot: automatic ways to bring in more work. Nothing goes to customers until you switch it on.</p>
      </div>
      <details className="card group space-y-3" id="reviews" data-fold>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden"><span className="card-title mb-0">Review requests</span><span className="text-muted transition-transform group-open:rotate-90" aria-hidden>›</span></summary>
        <div>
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
      </details>

      {toAsk > 0 && (
        <section className="card space-y-2 border-accent/50" data-review-catchup={toAsk}>
          <div className="card-title mb-0">⭐ {toAsk} past customer{toAsk === 1 ? " was" : "s were"} never asked for a review</div>
          <p className="text-sm text-muted">Jobs finished in the last 12 months with no review request. A steady stream of new Google reviews is the biggest thing you control for showing up in the map results. Each customer gets your review message once (25 at a time).</p>
          <ActionForm action={askPastCustomers.bind(null, b.slug)} submit={`Ask ${Math.min(toAsk, 25)} for a review`} pendingText="Sending…" confirm={`Send a review request to ${Math.min(toAsk, 25)} past customer${toAsk === 1 ? "" : "s"}?`}><span /></ActionForm>
        </section>
      )}

      <details className="card group space-y-3" id="referrals" data-fold>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden"><span className="card-title mb-0">Referral rewards</span><span className="text-muted transition-transform group-open:rotate-90" aria-hidden>›</span></summary>
        <div>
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
      </details>

      <details className="card group space-y-3" id="marketing" data-fold>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden"><span className="card-title mb-0">Marketing autopilot</span><span className="text-muted transition-transform group-open:rotate-90" aria-hidden>›</span></summary>
        <div>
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
              <label className="field">Check in on quiet requests ({"{name}"}, {"{business}"}, {"{work}"})
                <textarea className="input" name="reviveMessage" rows={3} maxLength={600} defaultValue={mk.reviveMessage} placeholder={DEFAULT_REVIVE} />
              </label>
              <label className="field">Win-back ({"{name}"}, {"{business}"}, {"{job}"}, {"{link}"}: your request form)
                <textarea className="input" name="winbackMessage" rows={3} maxLength={600} defaultValue={mk.winbackMessage} placeholder={defaultWinback(b.trade)} />
              </label>
              <p className="text-xs text-muted">Leave a message as it is to keep the default ({DEFAULT_REFERRAL_NUDGE.length} characters is about one text). Keep &ldquo;Reply STOP to opt out&rdquo; on offers.</p>
            </div>
          </details>
        </ActionForm>
      </details>
    </div>
  );
}
