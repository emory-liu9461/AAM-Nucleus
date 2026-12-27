import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { ActionForm } from "./ActionForm";
import { CopyButton } from "./CopyButton";
import { ReviewReply } from "./ReviewReply";
import type { Business } from "@/db/schema";
import { auditBusiness, mainService, savedSuggestions, siteAddress, type ChannelAudit } from "@/lib/optimize";
import { publicSite } from "@/lib/site-defaults";
import { metaConnected } from "@/lib/meta";
import { aiProvider } from "@/lib/ai-provider";
import { draftReply, fillSeo, makeSnippet, postReviewReply, refreshSuggestions, saveSeo, updateFacebookPage } from "@/app/optimize-actions";
import { SnippetEditor } from "./SnippetEditor";

const tone = (n: number) => (n >= 80 ? "text-good" : n >= 50 ? "text-amber-600 dark:text-amber-400" : "text-bad");

/** The marketing optimizer: channel scores, what to fix, AI-written profile text, review replies, Facebook update. */
export async function OptimizePanel({ b }: { b: Business }) {
  const [audit, sug, unreplied, url] = await Promise.all([
    auditBusiness(b),
    savedSuggestions(b.id),
    db.select().from(schema.socialItems).where(and(eq(schema.socialItems.businessId, b.id), eq(schema.socialItems.channel, "google"), eq(schema.socialItems.kind, "review"), eq(schema.socialItems.replied, false))).orderBy(desc(schema.socialItems.postedAt)).limit(10),
    siteAddress(b),
  ]);
  const site = publicSite(b);
  const seo = b.site?.seo ?? {};
  const overall = Math.round(audit.reduce((s, a) => s + a.score, 0) / audit.length);
  const todo = audit.flatMap((a) => a.checks.filter((c) => c.ok === false).map((c) => ({ ...c, channel: a.title }))).slice(0, 6);

  return (
    <div className="space-y-5" data-optimize id="optimize">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Optimize</h2>
          <p className="text-sm text-muted">How well your website, Google profile, Facebook and Instagram are set up to bring in customers, and what to fix first.</p>
        </div>
        <div className="text-right"><div className={`text-3xl font-bold ${tone(overall)}`} data-overall>{overall}</div><div className="text-xs text-muted">overall score</div></div>
      </header>

      <div className="grid gap-3 sm:grid-cols-4">
        {audit.map((a) => (
          <a key={a.key} href={`#${a.key}`} className="card hover:border-accent">
            <div className="text-sm text-muted">{a.title}</div>
            <div className={`text-2xl font-bold ${tone(a.score)}`}>{a.score}</div>
            <div className="text-xs text-muted">{a.checks.filter((c) => c.ok).length} of {a.checks.filter((c) => c.ok !== null).length} done{!a.connected && a.key !== "website" ? " · not connected" : ""}</div>
          </a>
        ))}
      </div>

      {todo.length > 0 && (
        <section className="card space-y-2">
          <h2 className="font-semibold">Fix these first</h2>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            {todo.map((t) => <li key={t.channel + t.key}><strong>{t.label}</strong> <span className="text-muted">({t.channel}){t.detail ? `: ${t.detail}` : ""}</span>{t.fix && <> · <FixLink {...t.fix} /></>}</li>)}
          </ol>
        </section>
      )}

      <section className="card space-y-3" id="suggestions">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold">AI-written profile text</h2>
            <p className="text-sm text-muted">Written from your services, city and recent jobs. Copy each one into the profile, or use it on the website with one click.{sug && ` Last written ${new Date(sug.at).toLocaleDateString()}.`}</p>
          </div>
          <ActionForm action={refreshSuggestions.bind(null, b.slug)} submit={sug ? "Write again" : "Write suggestions"} pendingText="Writing… (about 20 seconds)"><span /></ActionForm>
        </div>
        {!aiProvider() && <p className="text-sm text-bad">No AI key is set in Vercel (DEEPSEEK_API_KEY or ANTHROPIC_API_KEY), so suggestions can't be written.</p>}
        {sug && (
          <div className="grid gap-3 lg:grid-cols-2">
            <Suggest label="Website title (Google's blue link)" value={sug.seoTitle} limit={60} />
            <Suggest label="Website description (Google's snippet)" value={sug.seoDescription} limit={160} />
            <Suggest label="Google Business Profile description" value={sug.googleDescription} limit={750} where="Google profile → Edit profile → Description" />
            <Suggest label="Google categories" value={sug.googleCategories?.join(", ")} where="Edit profile → Business category (first one is the main category)" />
            <Suggest label="Facebook intro" value={sug.facebookAbout} limit={255} where="Or press Update Facebook Page below" />
            <Suggest label="Instagram bio" value={sug.instagramBio} limit={150} where="Instagram app → Edit profile → Bio" />
            <Suggest label="Search phrases to use in page text and posts" value={sug.keywords?.join(", ")} />
            <div className="rounded-lg border border-line p-3 text-sm">
              <div className="mb-1 font-medium">Post ideas for the next 2 weeks</div>
              <ul className="list-disc space-y-0.5 pl-5">{sug.postIdeas?.map((p) => <li key={p}>{p}</li>)}</ul>
              <Link href={`/b/${b.slug}/social/posts`} className="mt-2 inline-block text-xs text-accent hover:underline">Make a post →</Link>
            </div>
          </div>
        )}
      </section>

      <Channel a={audit[0]} top={audit[0].score < 100 && (
        <div className="rounded-lg border border-accent/30 bg-accent/5 p-3 text-sm" data-fill-seo>
          <p className="mb-2">Nucleus can write most of these for you: main city, service areas, service descriptions, about text, hours, photo captions, title and Google snippet. It only fills empty or too-short fields and never makes up reviews or an address.</p>
          <ActionForm action={fillSeo.bind(null, b.slug)} submit="✨ Fill in everything I can" pendingText="Writing… (up to a minute)" confirm="Fill in the empty Website SEO items now? Your website updates within a minute; you can edit anything afterwards under Website content."><span /></ActionForm>
        </div>
      )}>
        <div id="seo" className="space-y-2 border-t border-line pt-3">
          <h3 className="font-medium">Home page title and Google snippet</h3>
          <ActionForm action={saveSeo.bind(null, b.slug)} submit="Save to website" className="space-y-2">
            <SnippetEditor slug={b.slug} generate={makeSnippet} url={url} city={site.content.primaryCity || null} service={mainService(b)}
              fallbackTitle={`${b.name} | ${site.content.tagline}`}
              initial={{ title: seo.title ?? sug?.seoTitle ?? "", description: seo.description ?? sug?.seoDescription ?? "" }} />
            {!seo.title && sug?.seoTitle && <p className="text-xs text-muted">Filled in from the AI suggestion; press Save to use it.</p>}
          </ActionForm>
          {url && <p className="text-xs text-muted">Your site: <a className="text-accent hover:underline" href={url} target="_blank" rel="noreferrer">{url}</a> · <a className="text-accent hover:underline" href={`https://search.google.com/test/rich-results?url=${encodeURIComponent(url)}`} target="_blank" rel="noreferrer">Test with Google ↗</a> · <a className="text-accent hover:underline" href={`https://pagespeed.web.dev/analysis?url=${encodeURIComponent(url)}`} target="_blank" rel="noreferrer">Speed test ↗</a></p>}
        </div>
      </Channel>

      <Channel a={audit[1]}>
        {unreplied.length > 0 && (
          <div id="reviews" className="space-y-3 border-t border-line pt-3">
            <h3 className="font-medium">Reviews waiting for a reply</h3>
            {unreplied.map((r) => (
              <div key={r.id} className="space-y-2 rounded-lg border border-line p-3">
                <div className="text-sm"><strong>{r.author || "Customer"}</strong> <span className="text-amber-500">{"★".repeat(r.rating ?? 0)}</span> <span className="text-xs text-muted">{r.postedAt.toLocaleDateString()}</span></div>
                {r.text && <p className="text-sm text-muted">{r.text}</p>}
                <ReviewReply draft={draftReply.bind(null, b.slug, r.id)} post={postReviewReply.bind(null, b.slug, r.id)} />
              </div>
            ))}
          </div>
        )}
      </Channel>

      <Channel a={audit[2]}>
        {metaConnected(b) && (
          <div id="facebook-update" className="space-y-2 border-t border-line pt-3">
            <h3 className="font-medium">Update the Facebook Page</h3>
            <ActionForm action={updateFacebookPage.bind(null, b.slug)} submit="Update Facebook Page" pendingText="Updating…" className="grid gap-2 sm:grid-cols-2">
              <label className="field">Website<input className="input" name="website" defaultValue={url ?? ""} /></label>
              <label className="field">Phone<input className="input" name="phone" defaultValue={site.business.phone ?? ""} /></label>
              <label className="field sm:col-span-2">Intro (255 characters)<textarea className="input min-h-16" name="about" maxLength={255} defaultValue={sug?.facebookAbout ?? ""} /></label>
            </ActionForm>
          </div>
        )}
      </Channel>

      <Channel a={audit[3]} />
    </div>
  );
}

function FixLink({ label, href }: { label: string; href: string }) {
  return /^https?:/.test(href)
    ? <a className="text-accent hover:underline" href={href} target="_blank" rel="noreferrer">{label}</a>
    : <a className="text-accent hover:underline" href={href}>{label}</a>;
}

function Channel({ a, children, top }: { a: ChannelAudit; children?: React.ReactNode; top?: React.ReactNode }) {
  return (
    <section className="card space-y-3" id={a.key} data-channel={a.key}>
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-semibold">{a.title}</h2>
        <span className={`text-lg font-bold ${tone(a.score)}`}>{a.score}</span>
      </div>
      {a.note && <p className="text-sm text-muted">{a.note}</p>}
      {top}
      <ul className="divide-y divide-line text-sm">
        {a.checks.map((c) => (
          <li key={c.key} className="flex gap-3 py-2" data-check={c.key} data-ok={String(c.ok)}>
            <span className={`mt-0.5 w-4 shrink-0 text-center font-bold ${c.ok === null ? "text-muted" : c.ok ? "text-good" : "text-bad"}`}>{c.ok === null ? "i" : c.ok ? "✓" : "✗"}</span>
            <div className="min-w-0 flex-1">
              <div className="font-medium">{c.label}</div>
              {c.detail && <div className="break-words text-xs text-muted">{c.detail}</div>}
            </div>
            {c.fix && c.ok !== true && <span className="shrink-0 text-xs"><FixLink {...c.fix} /></span>}
          </li>
        ))}
      </ul>
      {children}
    </section>
  );
}

function Suggest({ label, value, limit, where }: { label: string; value?: string; limit?: number; where?: string }) {
  if (!value) return null;
  return (
    <div className="rounded-lg border border-line p-3 text-sm">
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="font-medium">{label}</span>
        <CopyButton value={value} label="Copy" />
      </div>
      <p className="whitespace-pre-line">{value}</p>
      <div className="mt-1 text-xs text-muted">{value.length}{limit ? ` / ${limit}` : ""} characters{where ? ` · ${where}` : ""}</div>
    </div>
  );
}
