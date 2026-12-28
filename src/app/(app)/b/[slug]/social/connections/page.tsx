import { OpenHash } from "@/components/OpenHash";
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


import Link from "next/link";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { chooseSocialAccount, connectYouTube, disconnectSocial, saveManualStats } from "@/app/actions";
import { fmtDateTime } from "@/lib/format";
import { SOCIAL_CHANNELS } from "@/lib/social";
import { googleConfigured, metaConfigured, youtubeConfigured } from "@/lib/social-sync";

export const dynamic = "force-dynamic";

/** Every outside account this business connects to: Facebook & Instagram, Google, YouTube, Buffer. */
export default async function SocialConnectionsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ connected?: string; error?: string; choose?: string }> }) {
  const [{ slug }, flash] = await Promise.all([params, searchParams]);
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
  const accounts = await db.select().from(schema.socialAccounts).where(eq(schema.socialAccounts.businessId, b.id));
  const acc = Object.fromEntries(accounts.map((a) => [a.channel, a]));
  const base = appBase(await headers());

  return (
    <div className="max-w-3xl space-y-6">
      <OpenHash />
      <div>
        <h1 className="text-xl font-semibold">Connections</h1>
        <p className="text-sm text-muted">Link this business&apos;s Facebook, Instagram, Google Business Profile, YouTube and Buffer. Stats, reviews and messages from them show up across Nucleus.</p>
      </div>
      {flash.connected && <div className="card border-good/40 text-sm">Connected {flash.connected === "meta" ? "Facebook" : flash.connected === "google" ? "Google Business Profile" : flash.connected}.{flash.choose && " You manage more than one, so check the one being tracked below."}</div>}
      {flash.error && <div className="card border-bad/40 text-sm text-bad">Couldn&apos;t connect: {flash.error}</div>}

      <details className="card group space-y-3" id="meta" data-fold>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden"><span className="card-title mb-0">Facebook &amp; Instagram</span><span className="text-muted transition-transform group-open:rotate-90" aria-hidden>›</span></summary>
        <div>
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
      </details>

      <details className="card group space-y-3" id="buffer" data-fold>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden"><span className="card-title mb-0">Buffer and the weekly post planner</span><span className="text-muted transition-transform group-open:rotate-90" aria-hidden>›</span></summary>
        <div>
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
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="filler" defaultChecked={bs.filler !== false} className="mt-1" data-filler /> <span>Not enough job photos? Fill the week with tips, seasonal checklists, questions answered and shared reviews, as text or a simple image in your colours. They wait for your approval like the others.</span></label>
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
      </details>

      <section className="space-y-3" id="accounts">
        <h2 className="text-lg font-semibold">Connected accounts</h2>
        <div className="grid gap-3 md:grid-cols-3">
          {([
            ["google", "Google Business Profile", "Reviews, rating, profile views, calls and website clicks", googleConfigured(), "google"],
            ["facebook", "Facebook & Instagram", "Followers, likes, comments and views for your Page and linked Instagram", metaConfigured(), "meta"],
          ] as const).map(([ch, title, what, configured, provider]) => {
            const a = acc[ch];
            const choices = a?.meta?.choices ? (JSON.parse(a.meta.choices) as { id: string; name: string }[]) : [];
            return (
              <div key={ch} className="card space-y-2 text-sm">
                <div className="font-semibold">{title}</div>
                <p className="text-xs text-muted">{what}</p>
                {a ? (
                  <>
                    <p>Tracking <strong>{a.name}</strong>{ch === "facebook" && acc.instagram ? <> and <strong>{acc.instagram.name}</strong></> : null}</p>
                    {choices.length > 1 && (
                      <form action={chooseSocialAccount.bind(null, b.slug, ch)} className="flex gap-2">
                        <select name="choice" defaultValue={a.externalId} className="input">{choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
                        <button className="btn-ghost">Switch</button>
                      </form>
                    )}
                    <p className="text-xs text-muted">{a.lastSyncAt ? `Updated ${fmtDateTime(a.lastSyncAt)}` : "Not updated yet"}</p>
                    {a.lastError && <p className="text-xs text-bad">Last update failed: {a.lastError}</p>}
                    <form action={disconnectSocial.bind(null, b.slug, ch)}><button className="text-xs text-muted hover:text-bad">Disconnect</button></form>
                  </>
                ) : configured ? (
                  <a className="btn" href={`/api/social/connect/${provider}?b=${b.slug}`}>Connect {ch === "google" ? "Google" : "Facebook"}</a>
                ) : (
                  <p className="text-xs text-muted">Needs setup first (see below).</p>
                )}
              </div>
            );
          })}
          <div className="card space-y-2 text-sm">
            <div className="font-semibold">YouTube</div>
            <p className="text-xs text-muted">Subscribers, views, likes and comments</p>
            {acc.youtube ? (
              <>
                <p>Tracking <strong>{acc.youtube.name}</strong></p>
                <p className="text-xs text-muted">{acc.youtube.lastSyncAt ? `Updated ${fmtDateTime(acc.youtube.lastSyncAt)}` : "Not updated yet"}</p>
                {acc.youtube.lastError && <p className="text-xs text-bad">Last update failed: {acc.youtube.lastError}</p>}
                <form action={disconnectSocial.bind(null, b.slug, "youtube")}><button className="text-xs text-muted hover:text-bad">Disconnect</button></form>
              </>
            ) : youtubeConfigured() ? (
              <ActionForm action={connectYouTube.bind(null, b.slug)} submit="Connect YouTube" className="space-y-2">
                <input className="input" name="channel" defaultValue={b.site?.social?.youtube ?? ""} placeholder="https://youtube.com/@yourbusiness" required />
              </ActionForm>
            ) : (
              <p className="text-xs text-muted">Needs setup first (see below).</p>
            )}
          </div>
        </div>
      </section>

      <details className="card group space-y-3" data-fold>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden"><span className="card-title mb-0">Enter numbers by hand</span><span className="text-muted transition-transform group-open:rotate-90" aria-hidden>›</span></summary>
        <div>
          <p className="text-sm text-muted">For channels without an automatic connection (HomeStars, Houzz, Yelp, TikTok, LinkedIn, Nextdoor…). Copy the numbers from your profile once a month; leave any field blank.</p>
        </div>
        <ActionForm action={saveManualStats.bind(null, b.slug)} submit="Save numbers" className="grid gap-3 sm:grid-cols-4">
          <label className="field sm:col-span-4">Channel
            <select className="input" name="channel" defaultValue="homestars">
              {SOCIAL_CHANNELS.map((c) => <option key={c.key} value={c.key}>{c.name}{acc[c.key] ? " (connected: updates automatically)" : ""}</option>)}
            </select>
          </label>
          <label className="field">Followers<input className="input" name="followers" inputMode="numeric" /></label>
          <label className="field">Reviews<input className="input" name="reviewsCount" inputMode="numeric" /></label>
          <label className="field">Rating (1–5)<input className="input" name="rating" inputMode="decimal" placeholder="4.8" /></label>
          <label className="field">Views<input className="input" name="views" inputMode="numeric" /></label>
          <label className="field">Likes<input className="input" name="likes" inputMode="numeric" /></label>
          <label className="field">Comments<input className="input" name="comments" inputMode="numeric" /></label>
        </ActionForm>
      </details>

      <details className="card text-sm" open={!googleConfigured() && !metaConfigured() && !youtubeConfigured()}>
        <summary className="cursor-pointer font-semibold">Setting up automatic connections</summary>
        <div className="mt-3 space-y-4 text-muted">
          <div>
            <p className="font-medium text-ink">Google Business Profile {googleConfigured() ? "✓" : ""}</p>
            <ol className="ml-5 list-decimal space-y-1">
              <li>In Google Cloud Console, create a project and enable the Business Profile APIs (My Business Account Management, Business Information, Business Profile Performance, and the Google My Business API for reviews).</li>
              <li>Request Business Profile API access for the project (Google approves this; it can take a few days).</li>
              <li>Create an OAuth client (Web application) with this redirect URL:<div className="mt-1"><CopyField value={`${base}/api/social/callback/google`} /></div></li>
              <li>Add <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> in Vercel and redeploy.</li>
            </ol>
          </div>
          <div>
            <p className="font-medium text-ink">Facebook &amp; Instagram {metaConfigured() ? "✓" : ""}</p>
            <ol className="ml-5 list-decimal space-y-1">
              <li>At developers.facebook.com, create an app (type: Business) and add Facebook Login.</li>
              <li>Add this as a valid OAuth redirect URL:<div className="mt-1"><CopyField value={`${base}/api/social/callback/meta`} /></div></li>
              <li>Your Instagram must be a Business or Creator account linked to your Facebook Page.</li>
              <li>Add <code>META_APP_ID</code> and <code>META_APP_SECRET</code> in Vercel and redeploy. While the app is in Development mode it works for Pages you&apos;re an admin of, which is all you need.</li>
            </ol>
          </div>
          <div>
            <p className="font-medium text-ink">YouTube {youtubeConfigured() ? "✓" : ""}</p>
            <ol className="ml-5 list-decimal space-y-1">
              <li>In Google Cloud Console, enable the YouTube Data API v3 and create an API key.</li>
              <li>Add it in Vercel as <code>YOUTUBE_API_KEY</code> and redeploy.</li>
            </ol>
          </div>
          <p>Daily updates run automatically on Vercel. Add <code>CRON_SECRET</code> (any long random text) in Vercel so only Vercel can start them.</p>
        </div>
      </details>
    </div>
  );
}
