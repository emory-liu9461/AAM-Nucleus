import type { Business } from "@/db/schema";
import { db, schema } from "@/db";
import { and, desc, eq } from "drizzle-orm";
import { money } from "@/lib/format";
import { SPEND_SOURCES } from "@/lib/metrics";
import { weeklyReviews } from "@/lib/weekly-review";
import { addSpend, deleteSpend, fillSeo, hideSiteReview, importSiteReviews, runReviewNow, setReviewImport, setWeeklyReview } from "@/app/optimize-actions";
import { reviewImportSettings } from "@/lib/review-import";
import { metaConnected } from "@/lib/meta";
import Link from "next/link";
import { auditBusiness } from "@/lib/optimize";
import { ActionForm } from "./ActionForm";
import { sourceName } from "./BizInsights";

/** This week's marketing review: the numbers vs last week, and what to do this week. */
export async function WeeklyReviewCard({ b }: { b: Business }) {
  const [r, ...older] = await weeklyReviews(b.id);
  const on = b.marketingSettings?.weeklyReview !== false;
  return (
    <section className="card space-y-3" id="review" data-weekly-review>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold">Weekly marketing review</h2>
          <p className="text-sm text-muted">
            Every Monday Nucleus compares last week with the week before and lists what to do this week for more views and leads. {on ? "It's also sent to your alert list." : "Weekly reviews are off."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ActionForm action={runReviewNow.bind(null, b.slug)} submit={r ? "Run again now" : "Run my first review"} pendingText="Reviewing… (about 30 seconds)" buttonClassName="btn-ghost"><span /></ActionForm>
          <form action={setWeeklyReview.bind(null, b.slug, !on)}><button className="text-xs text-muted hover:underline">{on ? "Turn off" : "Turn on"}</button></form>
        </div>
      </div>
      {!r ? <p className="text-sm text-muted">No review yet. The first one comes next Monday, or run one now.</p> : (
        <div className="space-y-3">
          <p className="text-sm"><span className="text-muted">{r.week}:</span> <strong>{r.headline}</strong></p>
          <div className="grid grid-cols-3 gap-2 text-sm sm:grid-cols-6">
            {r.numbers.map((n) => (
              <div key={n.label} className="rounded-lg border border-line p-2">
                <div className="text-xs text-muted">{n.label}</div>
                <div className="font-semibold">{n.now}</div>
                <div className={`text-xs ${n.now > n.before ? "text-good" : n.now < n.before ? "text-bad" : "text-muted"}`}>{n.now > n.before ? "▲" : n.now < n.before ? "▼" : "="} {n.before} before</div>
              </div>
            ))}
          </div>
          {r.wins.length > 0 && <p className="text-sm text-good">✓ {r.wins.join(" · ")}</p>}
          <ol className="space-y-2 text-sm">
            {r.actions.map((a, i) => (
              <li key={i} className="rounded-lg border border-line p-3">
                <div className="font-medium">{i + 1}. {a.title} <span className="ml-1 rounded bg-bg px-1.5 py-0.5 text-[10px] uppercase text-muted">{a.channel}</span></div>
                <div className="text-xs text-muted">{a.why}</div>
                <div className="mt-1">{a.how}</div>
              </li>
            ))}
          </ol>
          {r.posts.length > 0 && (
            <div className="text-sm">
              <div className="mb-1 font-medium">Posts to make this week</div>
              <ul className="space-y-0.5">{r.posts.map((p, i) => <li key={i}><span className="text-muted">{p.day} · {p.network}:</span> {p.idea}</li>)}</ul>
            </div>
          )}
          {!r.ai && <p className="text-xs text-muted">Written from simple rules. With an AI key set in Vercel, the review is tailored to your numbers.</p>}
          {older.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-accent">Earlier weeks</summary>
              <ul className="mt-2 space-y-1">{older.map((o) => <li key={o.at}><span className="text-muted">{o.week}:</span> {o.headline} <span className="text-xs text-muted">({o.actions.map((a) => a.title).join("; ")})</span></li>)}</ul>
            </details>
          )}
        </div>
      )}
    </section>
  );
}

/** Enter monthly marketing spend per channel, for cost per lead and return. */
export async function SpendCard({ b }: { b: Business }) {
  const rows = await db.select().from(schema.marketingSpend).where(eq(schema.marketingSpend.businessId, b.id)).orderBy(desc(schema.marketingSpend.month), desc(schema.marketingSpend.createdAt)).limit(24);
  const now = new Date();
  const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  return (
    <section className="card space-y-3" id="spend" data-spend>
      <div>
        <h2 className="font-semibold">Marketing spend</h2>
        <p className="text-sm text-muted">What you pay for ads and lead sites each month. The <Link className="text-accent hover:underline" href={`/b/${b.slug}`}>Dashboard</Link> turns it into cost per lead, cost per job won and sales per dollar.</p>
      </div>
      <ActionForm action={addSpend.bind(null, b.slug)} submit="Add" resetOnSuccess className="flex flex-wrap items-end gap-2">
        <label className="field">Month<input className="input" type="month" name="month" defaultValue={thisMonth} required /></label>
        <label className="field">Where<select className="input" name="source" defaultValue="google">{SPEND_SOURCES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="field">Amount ($)<input className="input w-28" name="amount" inputMode="decimal" placeholder="450" required /></label>
        <label className="field min-w-40 flex-1">Note <span className="text-xs font-normal text-muted">(optional)</span><input className="input" name="note" maxLength={200} placeholder="e.g. Google Ads December" /></label>
      </ActionForm>
      {rows.length > 0 && (
        <table className="tbl text-sm">
          <thead><tr><th>Month</th><th>Where</th><th className="text-right">Amount</th><th>Note</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.month}</td><td>{sourceName(r.source)}</td><td className="text-right">{money(r.amount)}</td><td className="text-muted">{r.note}</td>
                <td className="text-right"><form action={deleteSpend.bind(null, b.slug, r.id)}><button className="text-xs text-muted hover:text-bad">Remove</button></form></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** Website SEO score, what's missing, and the "fill in everything I can" button. */
export async function SeoFillCard({ b, compact = false }: { b: Business; compact?: boolean }) {
  const audit = (await auditBusiness(b)).find((a) => a.key === "website");
  if (!audit) return null;
  const missing = audit.checks.filter((c) => c.ok === false);
  return (
    <section className={compact ? "card space-y-2 text-sm" : "rounded-lg border border-accent/30 bg-accent/5 p-3 text-sm"} data-fill-seo>
      {compact && (
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="font-semibold">Website SEO</h2>
          <span className={`text-lg font-bold ${audit.score >= 80 ? "text-good" : audit.score >= 50 ? "text-accent" : "text-bad"}`}>{audit.score}/100</span>
        </div>
      )}
      {compact && missing.length > 0 && <p className="text-muted">Missing: {missing.map((c) => c.label.split(":")[0]).join(" · ")}</p>}
      {missing.length === 0 ? <p className="text-good">✓ Everything Nucleus can check is done.</p> : (
        <>
          <p>Nucleus can write most of these for you: main city, service areas, service descriptions, about text, hours, photo captions, title and Google snippet, all to Google&apos;s limits. It only fills empty or too-short fields and never makes up reviews or an address.</p>
          <ActionForm action={fillSeo.bind(null, b.slug)} submit="✨ Fill in everything I can" pendingText="Writing… (up to a minute)" confirm="Fill in the empty Website SEO items now? Your website updates within a minute; you can edit anything afterwards."><span /></ActionForm>
        </>
      )}
    </section>
  );
}

/** Google + Facebook reviews copied onto the website: settings, import now, and hide individual ones. */
export async function ReviewImportCard({ b }: { b: Business }) {
  const s = reviewImportSettings(b);
  const shown = (b.site?.reviews ?? []).filter((r) => r.ext);
  const [g] = await db.select({ id: schema.socialAccounts.id }).from(schema.socialAccounts).where(and(eq(schema.socialAccounts.businessId, b.id), eq(schema.socialAccounts.channel, "google")));
  const fb = metaConnected(b);
  return (
    <section className="card space-y-3" id="review-import" data-review-import>
      <div>
        <h2 className="font-semibold">Reviews from Google and Facebook</h2>
        <p className="text-sm text-muted">Your Google reviews and Facebook recommendations go straight onto the website every morning. Only reviews with written text at or above the star level you pick are shown, with the reviewer&apos;s first name and last initial and where the review came from.</p>
      </div>
      <ul className="text-sm">
        <li>{g ? "✓ Google connected" : <>✗ Google not connected: <Link className="text-accent hover:underline" href={`/b/${b.slug}/social/connections#accounts`}>Social → Connections</Link></>}</li>
        <li>{fb ? "✓ Facebook Page connected" : <>✗ Facebook not connected: <Link className="text-accent hover:underline" href={`/b/${b.slug}/social/connections#meta`}>Social → Connections</Link></>}</li>
      </ul>
      <ActionForm action={setReviewImport.bind(null, b.slug)} submit="Save" buttonClassName="btn-ghost" className="flex flex-wrap items-end gap-3">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="on" defaultChecked={s.on} /> Show them on my website</label>
        <label className="field">Lowest stars to show
          <select className="input w-28" name="minStars" defaultValue={String(s.minStars)}>
            <option value="5">5 only</option><option value="4">4 and up</option><option value="3">3 and up</option>
          </select>
        </label>
      </ActionForm>
      <ActionForm action={importSiteReviews.bind(null, b.slug)} submit="Import reviews now" pendingText="Importing…"><span /></ActionForm>
      {shown.length > 0 && (
        <div className="space-y-1 text-sm">
          <div className="font-medium">On your website now ({shown.length}){s.at && <span className="ml-1 text-xs font-normal text-muted">· updated {new Date(s.at).toLocaleDateString("en-CA", { month: "short", day: "numeric" })}</span>}</div>
          <ul className="divide-y divide-line">
            {shown.map((r) => (
              <li key={r.ext} className="flex items-start gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="text-xs text-muted">{"★".repeat(r.rating ?? 5)} · {r.name} · {r.city}</div>
                  <div className="line-clamp-2">{r.text}</div>
                </div>
                <form action={hideSiteReview.bind(null, b.slug, r.ext!)}><button className="text-xs text-muted hover:text-bad">Hide</button></form>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
