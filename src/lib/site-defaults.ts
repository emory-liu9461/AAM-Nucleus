import { formQuestions } from "./job-scope";
import { aiProvider } from "./ai-provider";
import type { Business, SiteContent, SiteSectionKey, SiteSectionText, SiteTheme } from "@/db/schema";
import { logoVersion, type LogoVariant } from "./arcus-logo";
import { slugify } from "./format";
import { prettyPhone } from "./twilio";

/*
 * Default website content per trade, so a brand-new business gets a complete,
 * sensible site immediately. Anything filled in on the Social tab overrides it.
 */

type Preset = { services: { name: string; summary: string }[]; hero: string; sub: string; warranty: string };

const PRESETS: Record<string, Preset> = {
  roofing: {
    hero: "Roofing done right, the first time",
    sub: "Replacements, repairs and storm damage, with free inspections and honest quotes.",
    warranty: "Workmanship warranty on every roof we install",
    services: [
      { name: "Roof Replacement", summary: "Complete tear-off and new roof systems in asphalt, metal and more." },
      { name: "Roof Repair", summary: "Leaks, missing shingles and flashing fixed fast, before small problems grow." },
      { name: "Storm Damage", summary: "Free inspections after hail and wind, and help working with your insurance." },
      { name: "Gutters", summary: "Seamless gutters, guards and downspouts that protect your home." },
      { name: "Skylights", summary: "New skylights and leak-free replacements that bring in natural light." },
      { name: "Inspections", summary: "Detailed roof inspections for buyers, sellers and peace of mind." },
    ],
  },
  remodeling: {
    hero: "Remodels you'll love coming home to",
    sub: "Kitchens, bathrooms, basements and additions, designed around how you live.",
    warranty: "Workmanship warranty on every project",
    services: [
      { name: "Kitchen Remodeling", summary: "Layouts, cabinets, counters and lighting for a kitchen that works." },
      { name: "Bathroom Remodeling", summary: "From quick refreshes to full spa-style renovations." },
      { name: "Basement Finishing", summary: "Turn unused space into living rooms, offices or guest suites." },
      { name: "Home Additions", summary: "More room without moving, permitted and built to code." },
      { name: "Decks & Patios", summary: "Outdoor living spaces built to last through every season." },
      { name: "Flooring", summary: "Hardwood, tile, LVP and more, installed with care." },
    ],
  },
  painting: {
    hero: "Fresh paint, flawless finish",
    sub: "Interior and exterior painting with careful prep, clean lines and a spotless cleanup.",
    warranty: "Workmanship warranty on every paint job",
    services: [
      { name: "Interior Painting", summary: "Walls, ceilings, trim and doors, with furniture and floors fully protected." },
      { name: "Exterior Painting", summary: "Siding, trim and doors, with thorough prep so the finish lasts for years." },
      { name: "Cabinet Painting", summary: "A smooth, durable factory-style finish that makes kitchens look new for a fraction of replacement cost." },
      { name: "Deck & Fence Staining", summary: "Cleaning, repairs and stain that protect wood from sun and weather." },
      { name: "Drywall Repair", summary: "Holes, cracks and water damage patched and textured to match before painting." },
      { name: "Commercial Painting", summary: "Offices, retail and rentals, scheduled around your business hours." },
    ],
  },
  cleaning: {
    hero: "A spotless space, without the hassle",
    sub: "Reliable home and office cleaning, on your schedule, by a team that shows up when it says it will.",
    warranty: "100% satisfaction: if something's missed, we come back and fix it",
    services: [
      { name: "Regular House Cleaning", summary: "Weekly, bi-weekly or monthly cleaning so your home always feels fresh." },
      { name: "Deep Cleaning", summary: "Top-to-bottom cleaning of kitchens, bathrooms, baseboards and more." },
      { name: "Move-In / Move-Out Cleaning", summary: "Empty-home cleaning that gets deposits back and new homes ready." },
      { name: "Post-Construction Cleaning", summary: "Dust, debris and residue removed after renovations and new builds." },
      { name: "Office & Commercial Cleaning", summary: "After-hours cleaning for offices, retail and common areas." },
      { name: "Window Cleaning", summary: "Streak-free interior and exterior windows, frames and tracks." },
    ],
  },
  landscaping: {
    hero: "Outdoor spaces you'll want to spend time in",
    sub: "Lawn care, gardens, hardscaping and seasonal cleanups for homes and businesses.",
    warranty: "Workmanship warranty on all installations",
    services: [
      { name: "Lawn Care", summary: "Mowing, edging, aeration and fertilizing for a healthy lawn." },
      { name: "Garden Design & Planting", summary: "Beds, shrubs and trees chosen to thrive in your yard." },
      { name: "Patios & Walkways", summary: "Interlock, flagstone and pavers, built on a solid base." },
      { name: "Retaining Walls", summary: "Durable walls that hold back soil and add usable space." },
      { name: "Spring & Fall Cleanups", summary: "Leaves, debris and beds cleared and ready for the season." },
      { name: "Snow Removal", summary: "Reliable winter plowing and shovelling for driveways and walkways." },
    ],
  },
  concrete: {
    hero: "Concrete work built to last",
    sub: "Driveways, patios, foundations and flatwork, done on schedule.",
    warranty: "Workmanship warranty on all concrete work",
    services: [
      { name: "Driveways", summary: "New driveways and replacements that handle years of traffic." },
      { name: "Patios", summary: "Plain, stamped and decorative patios for outdoor living." },
      { name: "Foundations", summary: "Footings, slabs and foundation walls for new builds and additions." },
      { name: "Sidewalks & Steps", summary: "Safe, level walkways and steps." },
      { name: "Concrete Repair", summary: "Crack repair, leveling and resurfacing." },
    ],
  },
  general: {
    hero: "Quality construction you can count on",
    sub: "Clear written quotes, clean job sites and work finished when we said it would be.",
    warranty: "Workmanship warranty on every job",
    services: [
      { name: "Remodeling", summary: "Interior renovations from single rooms to whole homes." },
      { name: "Additions", summary: "More space, permitted and built to code." },
      { name: "Repairs", summary: "Reliable fixes, big and small." },
      { name: "Exterior Work", summary: "Siding, windows, doors, decks and more." },
    ],
  },
};

function presetFor(trade: string): Preset {
  const t = trade.toLowerCase();
  if (t.includes("roof")) return PRESETS.roofing;
  if (t.includes("remodel") || t.includes("renovat") || t.includes("kitchen") || t.includes("bath")) return PRESETS.remodeling;
  if (t.includes("paint") || t.includes("stain") || t.includes("coating")) return PRESETS.painting;
  if (t.includes("clean") || t.includes("janitor") || t.includes("maid")) return PRESETS.cleaning;
  if (t.includes("landscap") || t.includes("lawn") || t.includes("garden")) return PRESETS.landscaping;
  if (t.includes("concrete") || t.includes("paving") || t.includes("masonry")) return PRESETS.concrete;
  return PRESETS.general;
}

export type PublicSite = ReturnType<typeof publicSite>;

/** Website looks. Each business can pick one; by default the trade decides, so sister businesses look different. */
export const SITE_THEMES: { key: SiteTheme; name: string; text: string }[] = [
  { key: "classic", name: "Classic", text: "Clean and light, with a subtle grid. Works for any trade." },
  { key: "bold", name: "Bold", text: "Dark header and top section, tall condensed capitals, square corners. Strong and no-nonsense." },
  { key: "fresh", name: "Fresh", text: "Friendly rounded font, pill buttons and soft tints. Bright and approachable." },
  { key: "elegant", name: "Elegant", text: "Serif headings on warm cream with fine lines. Refined, for higher-end work." },
  { key: "modern", name: "Modern", text: "Geometric font, a colour gradient up top and floating cards. Sleek and current." },
];

export function themeForTrade(trade: string): SiteTheme {
  const t = trade.toLowerCase();
  if (/roof|concrete|paving|masonry|excavat|demolit/.test(t)) return "bold";
  if (/clean|janitor|maid|landscap|lawn|garden/.test(t)) return "fresh";
  if (/paint|stain|coating|interior|design/.test(t)) return "elegant";
  if (/remodel|renovat|kitchen|bath|construct|contract|build/.test(t)) return "modern";
  return "classic";
}

export const presetWarranty = (trade: string) => presetFor(trade).warranty;

/** Satisfaction guarantee, in days (Website content → Why choose you). 0 = none. */
export const guaranteeDays = (b: Pick<Business, "site">) => Math.max(0, Math.round(b.site?.guaranteeDays ?? 14));
/** 14 -> "2 weeks", 7 -> "1 week", 10 -> "10 days" */
export const guaranteeWithin = (days: number) => (days % 7 === 0 ? `${days / 7} week${days === 7 ? "" : "s"}` : `${days} day${days === 1 ? "" : "s"}`);
/** 14 -> "2-week guarantee", 10 -> "10-day guarantee" */
export const guaranteeLabel = (days: number) => (days % 7 === 0 ? `${days / 7}-week guarantee` : `${days}-day guarantee`);

/* ---------- editable page sections: defaults ---------- */

export const SECTION_LABELS: Record<SiteSectionKey, string> = {
  trust: "Trust points (under the top of the home page)",
  services: "Services",
  projects: "Recent projects (photos)",
  process: "How it works",
  reviews: "Reviews",
  about: "About us",
  priorities: "What we stand for",
  cta: "Call to action (bottom of every page)",
};

export function defaultSections(b: Pick<Business, "name" | "trade">, c: SiteContent): Record<SiteSectionKey, Required<SiteSectionText>> {
  const name = b.name.replace(/\.+$/, "");
  const sec = (eyebrow: string, title: string, intro = "") => ({ show: true, eyebrow, title, intro });
  return {
    trust: sec("", ""),
    services: sec("", `${b.trade} services`, "Every job gets a clear written quote, a clean job site and work we stand behind."),
    projects: sec("", "Recent projects"),
    process: sec("", "Simple from first call to final walkthrough"),
    reviews: sec("", "What our customers say"),
    about: sec("", "Who you'll be working with"),
    priorities: sec("", "What we stand for", `At ${name}, we pride ourselves on these, in this order:`),
    cta: sec("", "Ready to get started?", `Free, no-obligation quotes.${c.hours ? ` ${c.hours}.` : ""}`),
  };
}

/**
 * Only what the business has told us: "Licensed" needs a licence number, "Insured" the box ticked,
 * a warranty the owner's own wording. Nothing on the website is claimed on their behalf.
 */
export function defaultTrustPoints(c: SiteContent, warranty: string | null) {
  const licensed = c.license ? `License ${c.license}` : null;
  return [
    ...(licensed || c.insured
      ? [{ label: licensed && c.insured ? "Licensed & insured" : licensed ? "Licensed" : "Fully insured", detail: [licensed, c.insured ? (licensed ? "insured for your protection" : "Insured for your protection") : null].filter(Boolean).join(", ") }]
      : []),
    ...(guaranteeDays({ site: c }) ? [{ label: guaranteeLabel(guaranteeDays({ site: c })), detail: `Not satisfied? Tell us within ${guaranteeWithin(guaranteeDays({ site: c }))} and we'll make it right` }] : []),
    ...(warranty ? [{ label: "Warranty", detail: warranty }] : []),
    { label: "Fast response", detail: "Quick replies to every call, text and quote request" },
    { label: "Clear communication", detail: "Schedules, updates and photos at every step" },
    c.yearsInBusiness ? { label: `${c.yearsInBusiness}+ years`, detail: "Serving our neighbours" } : { label: "Free quotes", detail: "Clear, written estimates" },
  ];
}

export const defaultPriorities = (c: SiteContent) => [
  { title: "Quality work", text: `Done right the first time, with careful prep and clean finishes.${guaranteeDays({ site: c }) ? ` Not satisfied? Tell us within ${guaranteeWithin(guaranteeDays({ site: c }))} and we'll make it right.` : ""}` },
  { title: "Transparency and service", text: "Clear quotes, honest answers, and updates with photos so you always know where things stand." },
  { title: "On time and fairly priced", text: "We show up when we say we will and stick to the price we agreed." },
];

export const DEFAULT_PROCESS = [
  { title: "Request a quote", text: "Tell us about your project online or by phone." },
  { title: "Site visit", text: "We visit, measure and talk through your options." },
  { title: "Clear estimate", text: "A written, itemized price, with no surprises." },
  { title: "Quality work", text: "We do the job right, clean up, and stand behind it." },
];

/** Lines of "Title | text" <-> list items (used by the editor). */
export const toLines = (list: { a: string; b?: string }[]) => list.map((x) => (x.b ? `${x.a} | ${x.b}` : x.a)).join("\n");

/** The Arcus logo family (files in public/brand/arcus and site/public/brand/arcus). */
export const BRAND_LOGOS: { key: string; name: string; accent: string; trade: RegExp }[] = [
  { key: "arcus-painting", name: "Arcus Painting", accent: "#0F8B8D", trade: /paint|stain|coating/i },
  { key: "arcus-cleaning", name: "Arcus Cleaning", accent: "#2E9E5B", trade: /clean|janitor|maid/i },
  { key: "arcus-roofing", name: "Arcus Roofing", accent: "#B5452F", trade: /roof/i },
  { key: "arcus-renovations", name: "Arcus Renovations", accent: "#7A5BA6", trade: /remodel|renovat|kitchen|bath/i },
  { key: "arcus-concrete", name: "Arcus Concrete", accent: "#5B6B7F", trade: /concrete|paving|masonry/i },
  { key: "arcus-landscaping", name: "Arcus Landscaping", accent: "#4C8C2B", trade: /landscap|lawn|garden/i },
  { key: "arcus-construction", name: "Arcus Construction", accent: "#D9822B", trade: /construct|contract|build|general/i },
  { key: "arcus", name: "Arcus (parent brand)", accent: "#1C2B3A", trade: /$^/ },
];

/**
 * Chosen logo, or automatic: a business named "Arcus …" gets a logo drawn from its name
 * ("auto": the arch, ARCUS, and the rest of the name underneath), so renaming the business
 * renames the logo. A ready-made trade logo can still be picked by hand.
 */
export function logoFor(b: Pick<Business, "name" | "trade" | "site">) {
  // Logos saved under an earlier brand name (Credence, Astra, Archen) carry over to the matching Arcus logo.
  const chosen = b.site?.logo?.replace(/^(credence|astra|archen)/, "arcus");
  if (chosen === "none") return null;
  if (chosen && BRAND_LOGOS.some((l) => l.key === chosen)) return chosen;
  if (!/^arcus\b/i.test(b.name.trim())) return null;
  return "auto";
}

/** Keystone / second-line colour for a generated logo: the trade's colour, else the business's brand colour. */
export function logoAccent(b: Pick<Business, "name" | "trade" | "color">) {
  return BRAND_LOGOS.find((l) => l.key !== "arcus" && (l.trade.test(b.trade) || l.trade.test(b.name)))?.accent ?? b.color;
}

/** Where a business's logo image is, in Nucleus (generated logos come from /api/public/logo). */
export function logoUrl(b: Pick<Business, "slug" | "name" | "trade" | "color" | "site">, variant: LogoVariant = "horizontal") {
  const key = logoFor(b);
  if (!key) return null;
  if (key === "auto") return `/api/public/logo/${b.slug}/${variant}?v=${logoVersion(b.name, logoAccent(b))}`;
  return `/brand/arcus/${key}${variant === "horizontal" ? "" : variant === "white" ? "-white" : variant === "stacked" ? "-stacked" : "-mark"}.svg`;
}

/** Everything the public website needs, and nothing private. */
export function publicSite(b: Business) {
  const p = presetFor(b.trade);
  const c: SiteContent = b.site ?? {};
  const fromForm = (b.formServices ?? "").split("\n").map((n) => n.trim()).filter(Boolean).map((name) => ({ name, summary: "" }));
  const services = c.services?.length ? c.services : fromForm.length ? fromForm : p.services;
  const primaryCity = c.primaryCity || c.serviceAreas?.[0] || "";
  const presetSummary = (name: string) => p.services.find((s) => s.name.toLowerCase() === name.toLowerCase())?.summary;
  return {
    business: {
      name: b.name,
      slug: b.slug,
      trade: b.trade,
      color: b.color,
      // The number customers call: the listed phone, or the Twilio number (it rings the team's
      // phones and takes voicemail) when no separate phone is listed.
      phone: b.phone || (b.phoneSettings?.number ? prettyPhone(b.phoneSettings.number) : null),
      // The number customers can text: the business's Twilio number (where texts reach the Inbox
      // and the AI), or the listed phone when there's no Twilio number.
      textPhone: b.phoneSettings?.number ? prettyPhone(b.phoneSettings.number) : b.phone,
      email: b.email,
      domain: b.domain,
      formKey: b.formEnabled ? b.formKey : null,
      logo: logoFor(b),
      // For generated ("auto") logos: the colour to draw with, and a version that changes with the name.
      logoAccent: logoAccent(b),
      logoVersion: logoVersion(b.name, logoAccent(b)),
      // Show the AI chat on the website only when it's switched on and an API key is set.
      assistant: Boolean(b.assistant?.enabled && b.formEnabled && aiProvider()),
      // Offers weekly / every-2-weeks service: the quote form asks "How often?".
      recurring: Boolean(b.workflowSettings?.recurring),
    },
    content: {
      tagline: c.tagline || `${b.trade}${primaryCity ? ` in ${primaryCity}` : ""}`,
      heroHeadline: c.heroHeadline || p.hero,
      heroSubheadline: c.heroSubheadline || p.sub,
      about:
        c.about ||
        `${b.name} is a ${b.trade.toLowerCase()} company${primaryCity ? ` serving ${primaryCity} and the surrounding area` : ""}. We pride ourselves on quality work first, transparency and service second, and being on time and fairly priced third: clear written quotes, updates with photos as the work goes, clean job sites, and work we stand behind.`,
      yearsInBusiness: c.yearsInBusiness ?? null,
      license: c.license || null,
      // Claims and facts only as the owner entered them (the trade's suggestions are just placeholders in the editor).
      insured: c.insured ?? false,
      warranty: c.warranty || null,
      hours: c.hours || null,
      primaryCity,
      serviceAreas: (c.serviceAreas ?? []).filter(Boolean).map((name) => ({ name, slug: slugify(name) })),
      services: services.map((s) => ({ name: s.name, slug: slugify(s.name), summary: s.summary || presetSummary(s.name) || "" })),
      reviews: (c.reviews ?? []).filter((r) => r.name && r.text).map((r) => ({ ...r, rating: Math.min(5, Math.max(1, r.rating ?? 5)) })),
      financing: c.financing || null,
      theme: c.theme && SITE_THEMES.some((t) => t.key === c.theme) ? c.theme : themeForTrade(b.trade),
      ...pageSections(b, c, c.warranty || null),
      social: c.social ?? {},
      seo: c.seo ?? {},
      analytics: c.analytics ?? {},
      legal: c.legal ?? {},
      guaranteeDays: guaranteeDays(b),
    },
    // The owner's walkthrough questions asked on the quote form (answers start the job description).
    jobQuestions: formQuestions(b),
    // What the business uses, so the privacy policy names the right service providers.
    features: {
      texting: Boolean(b.phoneSettings?.number),
      calls: Boolean(b.phoneSettings?.number),
      email: Boolean(b.emailSettings?.fromAddress),
      chat: Boolean(b.assistant?.enabled && b.formEnabled && aiProvider()),
      aiProvider: aiProvider(),
      cardPayments: Boolean(b.paymentSettings?.stripeKey),
      social: Boolean(b.metaSettings?.pageId),
    },
  };
}

/** Editable sections, each falling back to its default. */
export function pageSections(b: Pick<Business, "name" | "trade">, c: SiteContent, warranty: string | null) {
  const defaults = defaultSections(b, c);
  const sections = Object.fromEntries(
    (Object.keys(defaults) as SiteSectionKey[]).map((k) => {
      const o = c.sections?.[k] ?? {};
      const d = defaults[k];
      return [k, { show: o.show ?? true, eyebrow: o.eyebrow ?? d.eyebrow, title: o.title || d.title, intro: o.intro ?? d.intro }];
    }),
  ) as Record<SiteSectionKey, Required<SiteSectionText>>;
  const clean = <T extends { detail?: string; text?: string }>(l: T[]) => l.filter(Boolean);
  return {
    trustPoints: c.trustPoints?.length ? clean(c.trustPoints).map((t) => ({ label: t.label, detail: t.detail ?? "" })) : defaultTrustPoints(c, warranty),
    priorities: c.priorities?.length ? c.priorities.map((t) => ({ title: t.title, text: t.text ?? "" })) : defaultPriorities(c),
    process: c.process?.length ? c.process.map((t) => ({ title: t.title, text: t.text ?? "" })) : DEFAULT_PROCESS,
    sections,
  };
}

/** "https://www.Foo.com/path" -> "foo.com" */
/** Page names at the top of the website; a business path can't use them (same list as the site's middleware). */
const RESERVED_PATHS = new Set(["about", "accessibility", "areas", "cookies", "logo", "privacy", "projects", "quote", "reviews", "services", "terms", "thank-you", "s", "not-configured", "brand", "fonts", "api"]);

/** "Arcus Cleaning" -> "arcuscleaning"-style path; null if empty or not allowed. */
export function normalizeSitePath(input: string | null | undefined) {
  if (!input) return null;
  const p = input.trim().toLowerCase().replace(/^\/+|\/+$/g, "").replace(/[\s_]+/g, "-").replace(/[^a-z0-9-]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return p && p.length <= 64 && !RESERVED_PATHS.has(p) ? p : null;
}

/** A business's address on the shared website project, before it has its own domain. */
export const previewLink = (base: string, b: { slug: string; sitePath?: string | null }, page = "") => `${base.replace(/\/$/, "")}/${b.sitePath || b.slug}${page}`;

/** Where the business's website lives: its own domain, else its path on the shared website project. */
export const websiteLink = (base: string | null, b: { slug: string; domain: string | null; sitePath?: string | null }, page = "") =>
  b.domain ? `https://${b.domain}${page}` : base ? previewLink(base, b, page) : null;

export function normalizeDomain(input: string | null | undefined) {
  if (!input) return null;
  const d = input.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/:\d+$/, "").replace(/^www\./, "");
  return /^[a-z0-9.-]+\.[a-z0-9-]{2,}$/.test(d) ? d : null;
}
