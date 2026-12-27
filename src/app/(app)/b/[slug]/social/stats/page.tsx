import Link from "next/link";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { db, schema } from "@/db";
import { chooseSocialAccount, connectYouTube, disconnectSocial, saveManualStats, syncSocialNow } from "@/app/actions";
import { ActionForm } from "@/components/ActionForm";
import { CopyField } from "@/components/CopyField";
import { Kpi } from "@/components/Kpi";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { requireBusinessPage } from "@/lib/session";
import { SOCIAL_CHANNELS, socialChannel } from "@/lib/social";
import { latestSocial, recentSocialItems, socialSummary } from "@/lib/social-stats";
import { googleConfigured, metaConfigured, youtubeConfigured } from "@/lib/social-sync";
import { appBase } from "@/lib/twilio";
import { marketingMetrics, resolveRange } from "@/lib/metrics";
import { MarketingStats } from "@/components/MarketingStats";
import { SpendCard, WeeklyReviewCard } from "@/components/MarketingPanels";
import { OptimizePanel } from "@/components/OptimizePanel";
import { RangePicker } from "@/components/RangePicker";
import { WhatWorksCard } from "@/components/WhatWorksCard";

const fmt = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toLocaleString());
const stars = (r: number | null) => (r ? "★".repeat(r) + "☆".repeat(5 - r) : "");
const NAME = (k: string) => socialChannel(k)?.name ?? k;

export default async function SocialStatsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ connected?: string; error?: string; choose?: string; range?: string }> }) {
  const [{ slug }, flash] = await Promise.all([params, searchParams]);
  const { business: b } = await requireBusinessPage(slug, "manage_business");
  const since = new Date(Date.now() - 30 * 864e5);
  const r = resolveRange(flash.range);
  const mkt = await marketingMetrics(b.id, r.from, r.to);
  const [rows, summary, reviews, comments, accounts] = await Promise.all([
    latestSocial([b.id]),
    socialSummary([b.id], since, new Date(Date.now() + 1000)),
    recentSocialItems([b.id], 12, "review"),
    recentSocialItems([b.id], 12, "comment"),
    db.select().from(schema.socialAccounts).where(eq(schema.socialAccounts.businessId, b.id)),
  ]);
  const acc = Object.fromEntries(accounts.map((a) => [a.channel, a]));
  const base = appBase(await headers());
  const ordered = [...rows].sort((x, y) => SOCIAL_CHANNELS.findIndex((c) => c.key === x.channel) - SOCIAL_CHANNELS.findIndex((c) => c.key === y.channel));
  const google = rows.find((r) => r.channel === "google");

  return (
    <div className="max-w-5xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">Stats &amp; optimize</h1>
          <p className="text-sm text-muted">Social media, reviews, website traffic, calls and marketing spend in one place, with what to improve. Connected accounts update every morning.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2"><RangePicker value={r.key} /></div>
        {accounts.length > 0 && <ActionForm action={syncSocialNow.bind(null, b.slug)} submit="Update now" pendingText="Updating…" className="flex flex-wrap items-center gap-2"><span /></ActionForm>}
      </div>

      {flash.connected && <div className="card border-good/40 text-sm">Connected {flash.connected === "meta" ? "Facebook" : flash.connected === "google" ? "Google Business Profile" : flash.connected}.{flash.choose && " You manage more than one, so check the one being tracked below."}</div>}
      {flash.error && <div className="card border-bad/40 text-sm text-bad">Couldn&apos;t connect: {flash.error}</div>}

      <WeeklyReviewCard b={b} />
      <WhatWorksCard b={b} />

      <h2 className="text-lg font-semibold">Social media &amp; reviews <span className="text-sm font-normal text-muted">(last 30 days)</span></h2>
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Kpi label="Followers" value={fmt(summary.followers)} sub={summary.followerGrowth !== null ? `${summary.followerGrowth >= 0 ? "+" : ""}${summary.followerGrowth.toLocaleString()} in 30 days` : "across all channels"} tone={summary.followerGrowth !== null ? (summary.followerGrowth >= 0 ? "good" : "bad") : undefined} />
        <Kpi label="Reviews" value={fmt(summary.reviews)} sub={summary.rating ? `${summary.rating.toFixed(1)} ★ average` : "no ratings yet"} />
        <Kpi label="New reviews (30 days)" value={fmt(summary.newReviews)} sub={summary.newReviews ? `${summary.newReviewRating?.toFixed(1) ?? "—"} ★ · ${summary.unreplied} not replied to` : "from connected accounts"} tone={summary.unreplied ? "bad" : undefined} />
        <Kpi label="Views" value={fmt(summary.views)} sub="latest per channel (YouTube is all-time, others recent)" />
        <Kpi label="Likes" value={fmt(summary.likes)} sub="on recent posts" />
        <Kpi label="New comments (30 days)" value={fmt(summary.newComments)} sub="from connected accounts" />
      </section>

      <section className="card overflow-x-auto p-0">
        <div className="card-title px-4 pt-4">By channel</div>
        <table className="tbl">
          <thead><tr><th>Channel</th><th className="text-right">Followers</th><th className="text-right">Views</th><th className="text-right">Likes</th><th className="text-right">Comments</th><th className="text-right">Reviews</th><th className="text-right">Rating</th><th>Updated</th></tr></thead>
          <tbody>
            {ordered.length === 0 && <tr><td colSpan={8} className="py-8 text-center text-muted">No numbers yet. Connect an account or enter numbers below.</td></tr>}
            {ordered.map((r) => (
              <tr key={r.channel}>
                <td className="font-medium">{NAME(r.channel)}</td>
                <td className="text-right">{fmt(r.followers)}{r.followers !== null && r.followersBefore !== null && <div className={`text-xs ${r.followers >= r.followersBefore ? "text-good" : "text-bad"}`}>{r.followers >= r.followersBefore ? "+" : ""}{(r.followers - r.followersBefore).toLocaleString()}</div>}</td>
                <td className="text-right">{fmt(r.views)}</td>
                <td className="text-right">{fmt(r.likes)}</td>
                <td className="text-right">{fmt(r.comments)}</td>
                <td className="text-right">{fmt(r.reviewsCount)}</td>
                <td className="text-right">{r.rating ? `${r.rating.toFixed(1)} ★` : "—"}</td>
                <td className="text-xs text-muted">{fmtDate(r.day)} · {r.source === "api" ? "automatic" : "entered by hand"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {google?.extra && Object.keys(google.extra).length > 0 && (
          <p className="px-4 pb-3 text-xs text-muted">
            From your Google profile (last 28 days): {fmt(google.extra.calls)} calls · {fmt(google.extra.websiteClicks)} website clicks · {fmt(google.extra.directions)} direction requests.
          </p>
        )}
      </section>

      <MarketingStats m={mkt} per={[mkt]} list={[b]} hideSocial />

      {/* Cost per lead and return on spend are on the Dashboard (Marketing efficiency); spend is entered here. */}
      <SpendCard b={b} />

      <OptimizePanel b={b} />

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="card">
          <div className="card-title">Latest reviews</div>
          {reviews.length === 0 ? <p className="text-sm text-muted">Reviews appear here once Google Business Profile is connected.</p> : (
            <ul className="divide-y divide-line text-sm">
              {reviews.map((r) => (
                <li key={r.id} className="py-2">
                  <div className="flex items-center gap-2"><span className="text-amber-500">{stars(r.rating)}</span><span className="font-medium">{r.author ?? "Customer"}</span>
                    <span className="ml-auto text-xs text-muted">{NAME(r.channel)} · {fmtDate(r.postedAt)}</span></div>
                  {r.text && <p className="mt-1 line-clamp-3 text-muted">{r.text}</p>}
                  {!r.replied && <p className="mt-1 text-xs text-bad">Not replied to yet</p>}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="card">
          <div className="card-title">Latest comments</div>
          {comments.length === 0 ? <p className="text-sm text-muted">Comments appear here once Facebook, Instagram or YouTube is connected.</p> : (
            <ul className="divide-y divide-line text-sm">
              {comments.map((c) => (
                <li key={c.id} className="py-2">
                  <div className="flex items-center gap-2"><span className="font-medium">{c.author ?? "Someone"}</span>
                    <span className="ml-auto text-xs text-muted">{NAME(c.channel)} · {fmtDateTime(c.postedAt)}</span></div>
                  {c.text && <p className="mt-1 line-clamp-3 text-muted">{c.text}</p>}
                  {c.url && <a className="text-xs text-accent hover:underline" href={c.url} target="_blank" rel="noreferrer">Open and reply ↗</a>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

    </div>
  );
}
