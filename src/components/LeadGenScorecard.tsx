import Link from "next/link";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { Business } from "@/db/schema";
import { replySpeed, waitText } from "@/lib/speed";
import { phoneSettings } from "@/lib/sms";
import { reviewSettings } from "@/lib/reviews";
import { marketingSettings } from "@/lib/marketing";

/*
 * The five lead-gen methods that work best for home services, each with how this business is doing
 * on it over the last 30 days and the one next step. Order: answer fast, Google profile + reviews,
 * Local Services Ads, referrals, website + social views.
 */
type Row = { key: string; title: string; status: "good" | "warn" | "off"; line: string; next?: { label: string; href: string } };

export async function LeadGenScorecard({ b }: { b: Business }) {
  const to = new Date();
  const from = new Date(to.getTime() - 30 * 864e5);
  const [speed, rowsRaw] = await Promise.all([
    replySpeed([b.id], from, to),
    db.execute(sql`select
      (select count(*) from review_requests where business_id = ${b.id} and sent_at >= ${from.toISOString()}::timestamptz)::int as asks,
      (select count(*) from jobs where business_id = ${b.id} and status in ('completed','closed') and coalesce(closed_at, end_date::timestamptz) >= ${from.toISOString()}::timestamptz)::int as finished,
      (select count(*) from social_items where business_id = ${b.id} and kind = 'review' and posted_at >= ${from.toISOString()}::timestamptz)::int as new_reviews,
      (select count(*) from social_accounts where business_id = ${b.id} and channel = 'google')::int as gbp,
      (select count(*) from leads where business_id = ${b.id} and source = 'lsa' and is_test = false and created_at >= ${from.toISOString()}::timestamptz)::int as lsa_leads,
      (select count(*) from leads where business_id = ${b.id} and source = 'lsa' and stage = 'won' and is_test = false and created_at >= ${from.toISOString()}::timestamptz)::int as lsa_won,
      (select coalesce(sum(amount),0) from marketing_spend where business_id = ${b.id} and source = 'lsa' and month >= to_char(${from.toISOString()}::timestamptz, 'YYYY-MM'))::bigint as lsa_spend,
      (select count(*) from contacts where business_id = ${b.id} and partner_kind is not null)::int as partners,
      (select count(*) from leads where business_id = ${b.id} and (source = 'referral' or referred_by_id is not null) and is_test = false and created_at >= ${from.toISOString()}::timestamptz)::int as referrals,
      (select count(*) from site_visits where business_id = ${b.id} and new_session and created_at >= ${from.toISOString()}::timestamptz)::int as visits,
      (select count(*) from social_posts where business_id = ${b.id} and published_at >= ${from.toISOString()}::timestamptz)::int as posts`),
  ]);
  const d = (rowsRaw as unknown as Record<string, number | string>[])[0] ?? {};
  const v = (k: string) => Number(d[k] ?? 0);
  const p = phoneSettings(b);
  const rv = reviewSettings(b);
  const mk = marketingSettings(b);
  const hasLsaNumber = (b.phoneSettings?.trackingNumbers ?? []).some((t) => t.source === "lsa");
  const s = `/b/${b.slug}`;

  const rows: Row[] = [
    {
      key: "speed", title: "1. Answer new leads within 5 minutes",
      status: speed?.median == null ? "off" : speed.median <= 5 ? "good" : "warn",
      line: speed?.median == null ? "No new leads in the last 30 days." : `Typical first reply ${waitText(speed.median)} · ${Math.round(speed.within5 * 100)}% within 5 min${speed.never ? ` · ${speed.never} never answered` : ""}. Unanswered leads now get a second alert after 10 min.`,
      next: !p.missedCallTextBack ? { label: "Turn on missed-call text-back", href: `${s}/inbox/settings` } : !p.forwardTo.length ? { label: "Add a phone that rings", href: `${s}/inbox/settings` } : undefined,
    },
    {
      key: "google", title: "2. Google Business Profile + reviews",
      status: !rv.link || !v("gbp") ? "warn" : v("asks") >= Math.max(1, Math.round(v("finished") * 0.8)) ? "good" : "warn",
      line: `${v("asks")} review request${v("asks") === 1 ? "" : "s"} sent for ${v("finished")} finished job${v("finished") === 1 ? "" : "s"} · ${v("new_reviews")} new review${v("new_reviews") === 1 ? "" : "s"}${v("gbp") ? "" : " · Google profile not connected"}.`,
      next: !rv.link ? { label: "Add your Google review link", href: `${s}/social/marketing` } : !v("gbp") ? { label: "Connect Google profile", href: `${s}/social/stats` } : !rv.enabled ? { label: "Turn on automatic review requests", href: `${s}/social/marketing` } : { label: "Use the tracked profile link", href: `${s}/social/stats#what-works` },
    },
    {
      key: "lsa", title: "3. Google Local Services Ads (pay per lead)",
      status: hasLsaNumber ? (v("lsa_leads") ? "good" : "warn") : "off",
      line: hasLsaNumber
        ? `${v("lsa_leads")} lead${v("lsa_leads") === 1 ? "" : "s"} from the ads, ${v("lsa_won")} won${v("lsa_spend") && v("lsa_won") ? ` · ${"$"}${Math.round(v("lsa_spend") / 100 / v("lsa_won"))} per job won` : v("lsa_spend") ? "" : " · enter the spend to see cost per job"}.`
        : "Not tracked. Put a tracking number on your Local Services Ads profile so its calls are counted separately.",
      next: !hasLsaNumber ? { label: "Add a tracking number", href: `${s}/inbox/settings#tracking` } : !v("lsa_spend") ? { label: "Enter LSA spend", href: `${s}/social/stats#spend` } : undefined,
    },
    {
      key: "referrals", title: "4. Referrals and partners",
      status: v("referrals") ? "good" : mk.referral || v("partners") ? "warn" : "off",
      line: `${v("referrals")} referred request${v("referrals") === 1 ? "" : "s"} · ${v("partners")} referral partner${v("partners") === 1 ? "" : "s"}${mk.referral ? " · referral reminders on" : ""}.`,
      next: !v("partners") ? { label: "Add realtors or property managers", href: `${s}/contacts#partners` } : !mk.referral ? { label: "Turn on referral reminders", href: `${s}/social/marketing` } : undefined,
    },
    {
      key: "views", title: "5. Website + social views",
      status: v("posts") >= 8 ? "good" : v("posts") ? "warn" : "off",
      line: `${v("visits")} website visit${v("visits") === 1 ? "" : "s"} · ${v("posts")} post${v("posts") === 1 ? "" : "s"} published (aim for 3–4 a week).`,
      next: v("posts") < 8 ? { label: "Plan this week's posts", href: `${s}/social/posts` } : { label: "See what gets views", href: `${s}/social/stats#what-works` },
    },
  ];
  const icon = { good: "✅", warn: "⚠️", off: "○" } as const;
  return (
    <section className="card space-y-2" data-leadgen-scorecard>
      <div className="card-title mb-0">🎯 Lead generation: the 5 that work best <span className="text-xs font-normal text-muted">(last 30 days)</span></div>
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.key} className="flex flex-wrap items-start justify-between gap-2 py-2 text-sm" data-leadgen={r.key} data-status={r.status}>
            <div className="min-w-0 flex-1"><span className="mr-1">{icon[r.status]}</span><b>{r.title}</b><div className="text-xs text-muted">{r.line}</div></div>
            {r.next && <Link className="btn-ghost text-xs" href={r.next.href}>{r.next.label} →</Link>}
          </li>
        ))}
      </ul>
    </section>
  );
}
