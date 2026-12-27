import type { Business } from "@/db/schema";
import { CopyField } from "@/components/CopyField";
import { whatWorks } from "@/lib/post-performance";
import { siteAddress } from "@/lib/optimize";
import { businessTz } from "@/lib/calendar";

/** Social → Stats: what kind of post, day and time gets this business the most views, and tracked profile links. */
export async function WhatWorksCard({ b }: { b: Business }) {
  const [w, site] = await Promise.all([whatWorks(b.id, businessTz(b)), siteAddress(b).catch(() => null)]);
  const link = (source: string, medium: string) => (site ? `${site.replace(/\/$/, "")}/?utm_source=${source}&utm_medium=${medium}` : null);
  const links = [
    ["Google Business Profile → Website", link("gbp", "profile")],
    ["Google Business Profile → Appointment link", link("gbp", "booking")],
    ["Facebook Page → Website", link("facebook", "page")],
    ["Instagram bio link", link("instagram", "bio")],
  ].filter((x): x is [string, string] => Boolean(x[1]));
  return (
    <section className="card space-y-3" id="what-works" data-what-works>
      <div>
        <div className="card-title mb-1">📈 What gets you views</div>
        <p className="text-sm text-muted">
          {w.withNumbers
            ? `From ${w.withNumbers} post${w.withNumbers === 1 ? "" : "s"} published from Nucleus in the last 4 months (${w.avgViews} views on average). Updated every morning from Facebook and Instagram.`
            : "Publish posts from Nucleus (Social → Posts) with Facebook and Instagram connected: each morning Nucleus reads back their views, likes, shares and saves, and shows which kind of post, day and time works best for you."}
        </p>
      </div>
      {w.insights.length > 0 && (
        <ul className="space-y-1 text-sm" data-insights>
          {w.insights.map((i) => <li key={i.label}><b>{i.label}:</b> {i.text} <span className="text-xs text-muted">({i.sample} posts)</span></li>)}
        </ul>
      )}
      {w.withNumbers > 0 && w.insights.length === 0 && <p className="text-sm text-muted">No clear pattern yet. Try different kinds of posts (before/after sets, a short video, a customer review) on different days, and this fills in.</p>}
      {w.best.length > 0 && (
        <div className="text-sm">
          <div className="font-semibold">Top posts</div>
          <ol className="list-decimal space-y-1 pl-5">
            {w.best.map((p) => <li key={p.id}>{p.url ? <a className="text-accent hover:underline" href={p.url} target="_blank" rel="noreferrer">{p.caption || "(no caption)"}</a> : p.caption || "(no caption)"} <span className="text-xs text-muted">· {p.views} views</span></li>)}
          </ol>
        </div>
      )}
      <details className="text-sm" data-tracked-links>
        <summary className="cursor-pointer font-semibold">🔗 Tracked links for your profiles (see which profile sends website visits)</summary>
        <p className="mt-1 text-xs text-muted">Use these instead of the plain website address. Visits then show as their own source under Website traffic (e.g. &ldquo;Google Business Profile&rdquo; instead of all of Google), and leads from them are tagged too.</p>
        <div className="mt-2 grid gap-2">
          {links.length ? links.map(([l, url]) => <div key={l}><div className="text-xs font-semibold">{l}</div><CopyField value={url} /></div>) : <p className="text-xs text-muted">Publish your website first (Website tab) to get these links.</p>}
        </div>
      </details>
      <details className="text-sm">
        <summary className="cursor-pointer font-semibold">What reliably grows views for home-service businesses</summary>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-muted">
          <li>Short vertical videos (Reels) of a transformation: the first second shows the &ldquo;before&rdquo;, the end the &ldquo;after&rdquo;. Reels reach people who don&apos;t follow you yet.</li>
          <li>Carousels with 3+ photos (before, during, after) get swiped and saved, which Instagram rewards.</li>
          <li>Post 3–4 times a week at steady times; reply to every comment in the first hour.</li>
          <li>Name the neighbourhood or city in the caption and on Google posts: people search locally.</li>
          <li>Share each new Google review as a post, and add photos to your Google profile weekly.</li>
        </ul>
      </details>
    </section>
  );
}
