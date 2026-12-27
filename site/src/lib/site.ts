import { cache } from "react";
import { notFound } from "next/navigation";

/*
 * Loads a business's public website content from Nucleus.
 * The middleware turns each request's domain into a "site key":
 *   "roofingco.com"       -> look up by domain
 *   "slug~business-one"   -> look up by slug (the preview address's default site)
 *   "path~arcuscleaning"  -> look up by website path or slug; links get a "/arcuscleaning" prefix
 * Responses are cached for 60 seconds, so edits in Nucleus show up within a minute.
 */

export type Photo = { id: string; caption: string | null; kind: "before" | "after" | "photo"; service: string | null; area: string | null; width: number | null; height: number | null; pair?: string | null };

export type SectionKey = "trust" | "services" | "projects" | "process" | "reviews" | "about" | "priorities" | "cta";
export type SectionText = { show: boolean; eyebrow: string; title: string; intro: string };

/** A page section's wording and whether it's shown, with a fallback for an older Nucleus. */
export function section(s: Site, key: SectionKey, fallback: Omit<SectionText, "show">): SectionText {
  return s.content.sections?.[key] ?? { show: true, ...fallback };
}

export type JobQuestion = { key: string; label: string; kind: "number" | "text" | "choice" | "multi" | "yes"; unit?: string; options?: string[]; hint?: string };

export type Site = {
  business: {
    /** "/arcuscleaning" when the site is served under a path on a preview address, else "". */
    basePath?: string;
    name: string;
    slug: string;
    trade: string;
    color: string;
    phone: string | null;
    textPhone?: string | null; // number to text (older Nucleus versions leave it out: falls back to phone)
    email: string | null;
    domain: string | null;
    formKey: string | null;
    assistant?: boolean;
    recurring?: boolean;
    logo?: string | null; // "auto" = drawn from the business name (/logo/<variant>), or e.g. "arcus-painting" -> /brand/arcus/arcus-painting.svg
    logoAccent?: string;
    logoVersion?: string;
  };
  content: {
    tagline: string;
    heroHeadline: string;
    heroSubheadline: string;
    about: string;
    yearsInBusiness: number | null;
    license: string | null;
    insured: boolean;
    warranty: string | null; // only what the owner entered
    hours: string | null;
    primaryCity: string;
    serviceAreas: { name: string; slug: string }[];
    services: { name: string; slug: string; summary: string }[];
    reviews: { name: string; city?: string; text: string; rating: number }[];
    financing: string | null;
    theme?: "classic" | "bold" | "fresh" | "elegant" | "modern";
    // Editable in Nucleus (Social → Website content → Page sections). Optional so an older Nucleus still works.
    trustPoints?: { label: string; detail: string }[];
    priorities?: { title: string; text: string }[];
    process?: { title: string; text: string }[];
    sections?: Partial<Record<SectionKey, SectionText>>;
    social: Record<string, string>; // channel key -> profile URL (google, facebook, instagram, tiktok, …)
    analytics: { ga4?: string; googleAds?: string; metaPixel?: string };
    seo?: { title?: string; description?: string };
    legal?: { legalName?: string; address?: string; privacyOfficer?: string; privacyEmail?: string; taxNumber?: string };
    guaranteeDays?: number;
  };
  // What the business uses (older Nucleus versions leave this out).
  // Questions about the job asked on the quote form (older Nucleus versions leave this out).
  jobQuestions?: JobQuestion[];
  features?: { texting?: boolean; calls?: boolean; email?: boolean; chat?: boolean; cardPayments?: boolean; social?: boolean; aiProvider?: "deepseek" | "anthropic" | null };
  photos?: Photo[];
};

/** A project photo, from the website's own address (see app/media/photos), so it works in the browser too. */
export const photoUrl = (id: string) => `/media/photos/${id}`;

/**
 * src, srcSet and sizes for a project photo, so phones load a 480px or 960px WebP copy instead
 * of the full photo. `sizes` is how wide the photo shows, e.g. "(min-width: 1024px) 33vw, 100vw".
 */
export function photoImg(p: Pick<Photo, "id" | "width" | "height">, sizes = "100vw") {
  const u = photoUrl(p.id);
  return { src: u, srcSet: `${u}?w=480 480w, ${u}?w=960 960w, ${u} ${p.width ?? 1600}w`, sizes, width: p.width ?? undefined, height: p.height ?? undefined };
}

/** Before photos that have a matching after photo, as [before, after] pairs (Nucleus links them). */
export function photoPairs(s: Site): [Photo, Photo][] {
  const all = s.photos ?? [];
  const byId = new Map(all.map((p) => [p.id, p]));
  return all.flatMap((b) => {
    const a = b.kind === "before" && b.pair ? byId.get(b.pair) : undefined;
    return a && a.kind === "after" ? [[b, a] as [Photo, Photo]] : [];
  });
}

export const nucleusUrl = () => (process.env.NUCLEUS_URL ?? "http://localhost:3000").replace(/\/$/, "");

export const getSite = cache(async (key: string): Promise<Site> => {
  const decoded = decodeURIComponent(key);
  const byPath = decoded.startsWith("path~");
  const query = decoded.startsWith("slug~") || byPath ? `slug=${encodeURIComponent(decoded.slice(5))}` : `domain=${encodeURIComponent(decoded)}`;
  let res: Response;
  try {
    // No redirects: a redirect here means NUCLEUS_URL is wrong or Vercel's login protection is in the way.
    res = await fetch(`${nucleusUrl()}/api/public/site?${query}`, { redirect: "manual", next: { revalidate: 60, tags: [`site:${decoded}`] } });
  } catch {
    throw new Error(`Could not reach Nucleus at ${nucleusUrl()}. Set NUCLEUS_URL in the website project's environment variables.`);
  }
  if (res.status >= 300 && res.status < 400) {
    const to = res.headers.get("location") ?? "";
    throw new Error(`Nucleus at ${nucleusUrl()} redirected to ${to.slice(0, 120)}. ${/vercel\.com|sso|login/i.test(to) ? "That's a login page: turn off Vercel Deployment Protection for Nucleus' production address, or set NUCLEUS_URL to Nucleus' production domain (Nucleus project → Settings → Domains)." : "Set NUCLEUS_URL to exactly the Nucleus address, e.g. https://your-nucleus.vercel.app (no path)."}`);
  }
  if (res.status === 401 || res.status === 403) throw new Error(`Nucleus at ${nucleusUrl()} answered ${res.status}: Vercel Deployment Protection is blocking it. Use Nucleus' production domain for NUCLEUS_URL, or set Deployment Protection to "Only Preview Deployments".`);
  if (res.status === 404 && !(res.headers.get("content-type") ?? "").includes("json")) throw new Error(`${nucleusUrl()} doesn't look like Nucleus (no /api/public/site). Check NUCLEUS_URL.`);
  if (res.status === 404 || res.status === 400) notFound();
  // Shows in Vercel's logs for the website project (visitors see a friendly "be right back" page).
  if (!res.ok) throw new Error(`Nucleus returned ${res.status} for ${query}. If it's 500, run the database migrations (npm run db:migrate); check NUCLEUS_URL too.`);
  if (!(res.headers.get("content-type") ?? "").includes("json")) throw new Error(`${nucleusUrl()} answered with a web page instead of Nucleus data. Check NUCLEUS_URL is the Nucleus address (not the website's, no path) and that Vercel Deployment Protection isn't on for it.`);
  const site: Site = await res.json();
  site.business.basePath = byPath ? `/${decoded.slice(5)}` : "";
  return site;
});


/** Absolute base URL for canonical links, sitemaps and structured data. */
export const siteUrl = (s: Site) => (s.business.domain ? `https://${s.business.domain}` : "");

export const telHref = (phone: string | null) => (phone ? `tel:${phone.replace(/[^\d+]/g, "")}` : undefined);
/** sms: link that opens the visitor's texting app. */
export const smsHref = (phone: string | null | undefined) => (phone ? `sms:${phone.replace(/[^\d+]/g, "")}` : undefined);
/** Number to text: the business's texting number, else its phone. */
export const textNumber = (b: { phone: string | null; textPhone?: string | null }) => b.textPhone ?? b.phone;

export const schemaType = (trade: string) => (/roof/i.test(trade) ? "RoofingContractor" : /plumb/i.test(trade) ? "Plumber" : /electric/i.test(trade) ? "Electrician" : "GeneralContractor");

/** Display names for social profile links in the footer, in display order. */
export const SOCIAL_NAMES: [string, string][] = [
  ["google", "Google"], ["facebook", "Facebook"], ["instagram", "Instagram"], ["tiktok", "TikTok"], ["youtube", "YouTube"],
  ["linkedin", "LinkedIn"], ["x", "X"], ["nextdoor", "Nextdoor"], ["pinterest", "Pinterest"], ["houzz", "Houzz"],
  ["homestars", "HomeStars"], ["yelp", "Yelp"], ["angi", "Angi"],
];

/** A business's logo image: generated from its name ("auto"), or a ready-made Arcus file. Logos saved under earlier brand names map to Arcus. */
export function logoSrc(b: Pick<Site["business"], "logo" | "logoVersion" | "basePath">, variant: "" | "-white" | "-stacked" | "-mark" = "") {
  if (!b.logo) return "";
  if (b.logo === "auto") return `${b.basePath ?? ""}/logo/${variant ? variant.slice(1) : "horizontal"}?v=${b.logoVersion ?? ""}`;
  return `/brand/arcus/${b.logo.replace(/^(credence|astra|archen)/, "arcus")}${variant}.svg`;
}

/** The legal name, privacy contact and address used in the policies and footer, with sensible fallbacks. */
export function legalInfo(s: Site) {
  const l = s.content.legal ?? {};
  return {
    name: l.legalName || s.business.name,
    address: l.address || "",
    officer: l.privacyOfficer || "the owner",
    email: l.privacyEmail || s.business.email || "",
    taxNumber: l.taxNumber || "",
  };
}

/** Which optional trackers are set up (they only load after the visitor accepts cookies). */
export function trackers(s: Site) {
  const a = s.content.analytics ?? {};
  return { analytics: Boolean(a.ga4), ads: Boolean(a.googleAds || a.metaPixel) };
}
