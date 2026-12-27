import Link from "@/components/SiteLink";
import type { Site } from "@/lib/site";
import { section } from "@/lib/site";
import { nucleusUrl, smsHref, telHref, textNumber } from "@/lib/site";
import { Icon, Stars } from "./Icon";
import { QuoteForm } from "./QuoteForm";

export const endpointFor = (s: Site) => (s.business.formKey ? `${nucleusUrl()}/api/public/leads/${s.business.formKey}` : null);

/** Icon for a trust point, from its wording. */
function trustIcon(label: string) {
  const l = label.toLowerCase();
  if (/licen/.test(l)) return "badge";
  if (/insur|guarant|protect|safe/.test(l)) return "shield";
  if (/fast|quick|response|same.day|24/.test(l)) return "bolt";
  if (/communic|update|transparen|contact/.test(l)) return "chat";
  if (/year|since|experience/.test(l)) return "calendar";
  if (/quote|estimate/.test(l)) return "doc";
  if (/price|financ|cost/.test(l)) return "dollar";
  if (/local|home|famil/.test(l)) return "home";
  if (/review|rated|star/.test(l)) return "star";
  return "check";
}

export function trustPoints(s: Site) {
  const c = s.content;
  // Older Nucleus versions send no list: only claims the owner entered (a licence number, the insured box, their warranty).
  const list = c.trustPoints ?? [
    ...(c.license || c.insured ? [{ label: c.license && c.insured ? "Licensed & insured" : c.license ? "Licensed" : "Fully insured", detail: c.license ? `License ${c.license}` : "Insured for your protection" }] : []),
    ...(c.warranty ? [{ label: "Warranty", detail: c.warranty }] : []),
    c.yearsInBusiness ? { label: `${c.yearsInBusiness}+ years`, detail: "Serving our neighbors" } : { label: "Free quotes", detail: "Clear, written estimates" },
  ];
  return list.map((t) => ({ icon: trustIcon(t.label), label: t.label, detail: t.detail }));
}

export const DEFAULT_PRIORITIES = [
  { title: "Quality work", text: "Done right the first time, with careful prep and clean finishes." },
  { title: "Transparency and service", text: "Clear quotes, honest answers, and updates so you always know where things stand." },
  { title: "On time and fairly priced", text: "We show up when we say we will and stick to the price we agreed." },
];

/** What the business puts first, in order (home and About pages). */
export function Priorities({ site }: { site: Site }) {
  const sec = section(site, "priorities", { eyebrow: "", title: "What we stand for", intro: `At ${site.business.name.replace(/\.+$/, "")}, these come first, in this order:` });
  const list = site.content.priorities ?? DEFAULT_PRIORITIES;
  if (!sec.show || !list.length) return null;
  return (
    <div className="rounded-xl border border-line p-6">
      <h3 className="font-bold">{sec.title}</h3>
      {sec.intro && <p className="mt-1 text-sm text-muted">{sec.intro}</p>}
      <ol className="mt-4 space-y-4">
        {list.map((p, i) => (
          <li key={i} className="flex gap-3">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand text-sm font-bold text-on-night">{i + 1}</span>
            <div><div className="font-semibold">{p.title}</div>{p.text && <div className="text-sm text-muted">{p.text}</div>}</div>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* The top section differs most between themes (see globals.css for fonts and corners). */
const HERO: Record<string, { section: string; bg?: React.CSSProperties; dark: boolean; grid: boolean }> = {
  classic: { section: "bg-brand-soft", dark: false, grid: true },
  bold: { section: "bg-night border-t-4 border-brand", dark: true, grid: false },
  fresh: { section: "bg-brand-soft", dark: false, grid: false },
  elegant: { section: "bg-surface", dark: false, grid: false },
  modern: { section: "", bg: { background: "linear-gradient(135deg, var(--brand) 0%, var(--brand-dark) 55%, var(--night-deep) 100%)" }, dark: true, grid: false },
};

export function Hero({ site }: { site: Site }) {
  const { business: b, content: c } = site;
  const theme = c.theme ?? "classic";
  const h = HERO[theme] ?? HERO.classic;
  const onBrand = theme === "modern"; // the background is the brand colour, so buttons go white
  return (
    <section className={`relative overflow-hidden ${h.section} ${h.dark ? "text-on-night" : ""}`} style={h.bg}>
      {h.grid && <div aria-hidden className="absolute inset-0 opacity-[0.07]" style={{ backgroundImage: "linear-gradient(var(--brand) 1px, transparent 1px), linear-gradient(90deg, var(--brand) 1px, transparent 1px)", backgroundSize: "44px 44px" }} />}
      {theme === "fresh" && (
        <>
          <div aria-hidden className="absolute -right-24 -top-24 h-80 w-80 rounded-full opacity-40" style={{ background: "color-mix(in oklab, var(--brand) 22%, white)" }} />
          <div aria-hidden className="absolute -bottom-32 -left-20 h-72 w-72 rounded-full opacity-30" style={{ background: "color-mix(in oklab, var(--brand) 30%, white)" }} />
        </>
      )}
      {theme === "bold" && <div aria-hidden className="absolute inset-y-0 right-0 hidden w-1/3 opacity-[0.06] lg:block" style={{ backgroundImage: "repeating-linear-gradient(-45deg, var(--on-night) 0 2px, transparent 2px 18px)" }} />}
      <div className="wrap relative grid items-center gap-10 py-14 lg:grid-cols-[1.1fr_1fr] lg:py-20">
        <div>
          {c.primaryCity && <p className={`eyebrow flex items-center gap-1.5 ${onBrand ? "text-on-night/80" : ""}`} style={h.dark && !onBrand ? { color: "var(--brand-on-night)" } : undefined}><Icon name="pin" className="h-4 w-4" />{c.primaryCity}</p>}
          {theme === "elegant" && <div aria-hidden className="mt-4 h-px w-16 bg-brand" />}
          <h1 className={`mt-3 text-4xl font-extrabold tracking-tight sm:text-5xl lg:text-6xl ${h.dark ? "text-on-night" : "text-ink"}`}>{c.heroHeadline}</h1>
          <p className={`lead mt-5 max-w-xl ${h.dark ? "!text-on-night/80" : ""}`}>{c.heroSubheadline}</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link href="/quote" className={`btn-primary text-base ${onBrand ? "!bg-raised !text-brand-dark hover:!bg-raised/90" : ""}`}>Get a free quote <Icon name="arrow" className="h-4 w-4" /></Link>
            {b.phone && <a href={telHref(b.phone)} className={`btn-outline text-base ${h.dark ? "!border-on-night/30 !bg-transparent !text-on-night hover:!border-on-night" : ""}`}><Icon name="phone" className="h-4 w-4" />Call {b.phone}</a>}
            {textNumber(b) && <a href={smsHref(textNumber(b))} className={`btn-outline text-base ${h.dark ? "!border-on-night/30 !bg-transparent !text-on-night hover:!border-on-night" : ""}`} data-text-us><Icon name="chat" className="h-4 w-4" />Text us</a>}
          </div>
          {section(site, "trust", { eyebrow: "", title: "", intro: "" }).show && <ul className={`mt-8 grid max-w-lg grid-cols-2 gap-3 text-sm font-medium ${h.dark ? "text-on-night/90" : ""}`}>
            {trustPoints(site).map((t) => (
              <li key={t.label} className="flex items-center gap-2"><Icon name={t.icon} className={`h-5 w-5 ${onBrand ? "text-on-night" : "text-brand"}`} />{t.label}</li>
            ))}
          </ul>}
        </div>
        <div className={`rounded-2xl border border-line bg-raised p-6 text-ink`} id="quote">
          <QuoteForm businessName={site.business.name} recurring={Boolean(site.business.recurring)} endpoint={endpointFor(site)} services={c.services.map((s) => s.name)} compact heading="Request your free quote" />
        </div>
      </div>
    </section>
  );
}

/** Pick an icon that suits the service. */
export function serviceIcon(name: string, trade: string) {
  if (/paint|stain|cabinet|coat|finish/i.test(name) || /paint/i.test(trade)) return /repair|drywall/i.test(name) ? "wrench" : "brush";
  if (/repair|fix|drywall/i.test(name)) return "wrench";
  return "home";
}

export function PageHero({ title, intro }: { title: string; intro?: string }) {
  return (
    <section className="page-hero border-b border-line bg-brand-soft">
      <div className="wrap py-12 sm:py-16">
        <h1 className="mt-2 max-w-3xl text-4xl font-extrabold tracking-tight sm:text-5xl">{title}</h1>
        {intro && <p className="lead mt-4 max-w-2xl">{intro}</p>}
      </div>
    </section>
  );
}

export function TrustBar({ site }: { site: Site }) {
  if (!section(site, "trust", { eyebrow: "", title: "", intro: "" }).show) return null;
  return (
    <section className="border-b border-line">
      <div className="wrap grid grid-cols-2 gap-6 py-8 lg:grid-cols-3">
        {trustPoints(site).map((t) => (
          <div key={t.label} className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand"><Icon name={t.icon} /></span>
            <div><div className="font-semibold">{t.label}</div><div className="text-sm text-muted">{t.detail}</div></div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function ServicesGrid({ site, limit }: { site: Site; limit?: number }) {
  const list = limit ? site.content.services.slice(0, limit) : site.content.services;
  return (
    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {list.map((s) => (
        <Link key={s.slug} href={`/services/${s.slug}`} className="group rounded-xl border border-line bg-raised p-6 transition hover:-translate-y-0.5 hover:border-brand hover:shadow-lg hover:shadow-ink/5">
          <h3 className="mt-0 text-lg font-bold">{s.name}</h3>
          {s.summary && <p className="mt-2 text-sm text-muted">{s.summary}</p>}
          <span className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-brand">Learn more <Icon name="arrow" className="h-4 w-4 transition group-hover:translate-x-0.5" /></span>
        </Link>
      ))}
    </div>
  );
}

export const DEFAULT_PROCESS = [
  { title: "Request a quote", text: "Tell us about your project online or by phone." },
  { title: "Site visit", text: "We visit, measure and talk through your options." },
  { title: "Clear estimate", text: "A written, itemized price, with no surprises." },
  { title: "Quality work", text: "We do the job right, clean up, and stand behind it." },
];
export const STEP_ICONS = ["doc", "calendar", "dollar", "check", "wrench", "home", "star", "shield"];

export function Process({ site }: { site: Site }) {
  const sec = section(site, "process", { eyebrow: "How it works", title: "Simple from first call to final walkthrough", intro: "" });
  const steps = site.content.process ?? DEFAULT_PROCESS;
  if (!sec.show || !steps.length) return null;
  return (
    <section className="bg-surface py-16 sm:py-20">
      <div className="wrap">
        <h2 className="h2 mt-2">{sec.title}</h2>
        {sec.intro && <p className="lead mt-3 max-w-2xl">{sec.intro}</p>}
        <ol className={`mt-10 grid gap-6 sm:grid-cols-2 ${steps.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-4"}`}>
          {steps.map((s, i) => (
            <li key={i} className="rounded-xl border border-line bg-raised p-6">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand text-sm font-bold text-on-night">{i + 1}</span>
              <h3 className="mt-4 font-bold">{s.title}</h3>
              {s.text && <p className="mt-1 text-sm text-muted">{s.text}</p>}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

export function Reviews({ site, limit }: { site: Site; limit?: number }) {
  const list = limit ? site.content.reviews.slice(0, limit) : site.content.reviews;
  if (!list.length) return null;
  return (
    <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
      {list.map((r, i) => (
        <figure key={i} className="flex flex-col rounded-xl border border-line bg-raised p-6">
          <Stars n={r.rating} />
          <blockquote className="mt-3 flex-1 text-ink">&ldquo;{r.text}&rdquo;</blockquote>
          <figcaption className="mt-4 text-sm font-semibold">{r.name}{r.city && <span className="font-normal text-muted">, {r.city}</span>}</figcaption>
        </figure>
      ))}
    </div>
  );
}

/** Service areas as small chips: the first few, then the rest behind "Show all" (still in the page for Google). */
export function Areas({ site, show = 6 }: { site: Site; show?: number }) {
  const areas = site.content.serviceAreas;
  if (!areas.length) return null;
  const chip = (a: (typeof areas)[number]) => (
    <li key={a.slug}>
      <Link href={`/areas/${a.slug}`} className="inline-flex items-center gap-1 rounded-full border border-line bg-raised px-3 py-1 text-sm hover:border-brand hover:text-brand">
        <Icon name="pin" className="h-3.5 w-3.5 text-brand" />{a.name.replace(/, [A-Z]{2}$/, "")}
      </Link>
    </li>
  );
  const rest = areas.slice(show);
  return (
    <div data-areas>
      <ul className="flex flex-wrap gap-1.5">{areas.slice(0, show).map(chip)}</ul>
      {rest.length > 0 && (
        <details className="group mt-2">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-sm font-medium text-brand hover:underline [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">Show all {areas.length} areas</span>
            <span className="hidden group-open:inline">Show fewer</span>
            <span aria-hidden className="transition-transform group-open:rotate-180">▾</span>
          </summary>
          <ul className="mt-2 flex flex-wrap gap-1.5">{rest.map(chip)}</ul>
        </details>
      )}
    </div>
  );
}

export function CtaBand({ site, title }: { site: Site; title?: string }) {
  const b = site.business;
  const sec = section(site, "cta", { eyebrow: "", title: "Ready to get started?", intro: `Free, no-obligation quotes.${site.content.hours ? ` ${site.content.hours}.` : ""}` });
  if (!sec.show) return null;
  return (
    <section className="bg-brand">
      <div className="wrap flex flex-col items-start justify-between gap-6 py-12 text-on-night md:flex-row md:items-center">
        <div>
          <h2 className="text-3xl font-bold tracking-tight">{title ?? sec.title}</h2>
          {sec.intro && <p className="mt-2 text-on-night/85">{sec.intro}</p>}
        </div>
        <div className="flex flex-wrap gap-3">
          <Link href="/quote" className="inline-flex items-center gap-2 rounded-lg bg-raised px-5 py-3 font-semibold text-brand-dark hover:bg-raised/90">Get a free quote</Link>
          {b.phone && <a href={telHref(b.phone)} className="inline-flex items-center gap-2 rounded-lg border border-on-night/40 px-5 py-3 font-semibold text-on-night hover:bg-raised/10"><Icon name="phone" className="h-4 w-4" />Call {b.phone}</a>} {textNumber(b) && <a href={smsHref(textNumber(b))} data-text-us className="inline-flex items-center gap-2 rounded-lg border border-on-night/40 px-5 py-3 font-semibold text-on-night hover:bg-raised/10"><Icon name="chat" className="h-4 w-4" />Text us</a>}
        </div>
      </div>
    </section>
  );
}

export function Section({ title, intro, children, action }: { title: string; intro?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="py-16 sm:py-20">
      <div className="wrap">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="h2 mt-2">{title}</h2>
            {intro && <p className="lead mt-3 max-w-2xl">{intro}</p>}
          </div>
          {action}
        </div>
        <div className="mt-10">{children}</div>
      </div>
    </section>
  );
}
