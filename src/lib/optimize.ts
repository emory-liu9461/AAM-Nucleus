import { and, desc, eq, gte, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business } from "@/db/schema";
import { publicSite } from "@/lib/site-defaults";
import { websiteBaseUrl } from "@/lib/app-settings";
import { reviewSettings } from "@/lib/reviews";
import { marketingSettings } from "@/lib/marketing";
import { graph, metaConnected, metaSettings, pageToken } from "@/lib/meta";
import { googleAccess, googleConfigured } from "@/lib/social-sync";
import { googleProfile } from "@/lib/social-sync/google";
import { aiWrite, parseJsonReply } from "@/lib/ai-write";
import { prettyPhone } from "@/lib/twilio";
import { DESC_MAX, DESC_MIN, TITLE_MAX, TITLE_MIN, snippetProblems } from "@/lib/snippet";

/*
 * Marketing optimizer: checks the website's SEO, the Google Business Profile, the Facebook Page and
 * Instagram against what customers and Google look for, and says what to fix. Live details come from
 * the connected accounts (Google, Meta); everything else from Nucleus's own data.
 */

export type Check = { key: string; label: string; ok: boolean | null; detail?: string; fix?: { label: string; href: string } };
export type ChannelAudit = { key: "website" | "google" | "facebook" | "instagram"; title: string; connected: boolean; score: number; checks: Check[]; note?: string };

const digits = (s?: string | null) => (s ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
const host = (u?: string | null) => {
  try { return u ? new URL(/^https?:/.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, "").toLowerCase() : ""; } catch { return ""; }
};
const score = (checks: Check[]) => {
  const scored = checks.filter((c) => c.ok !== null);
  return scored.length ? Math.round((scored.filter((c) => c.ok).length / scored.length) * 100) : 0;
};
const DAY = 864e5;

/** The public website address: the business's own domain, else its preview path. */
export async function siteAddress(b: Business) {
  if (b.domain) return `https://${b.domain}`;
  const base = await websiteBaseUrl();
  return base ? `${base}/${b.sitePath || b.slug}` : null;
}

export async function auditBusiness(b: Business): Promise<ChannelAudit[]> {
  const site = publicSite(b);
  const c = b.site ?? {};
  const base = `/b/${b.slug}`;
  const city = site.content.primaryCity;
  const cityWord = (city || "").split(",")[0].trim().toLowerCase();
  const trade = b.trade.toLowerCase();
  const phone = site.business.phone;
  const url = await siteAddress(b);
  const since30 = new Date(Date.now() - 30 * DAY);

  const [photos, posts, items, accounts] = await Promise.all([
    db.select({ caption: schema.projectPhotos.caption }).from(schema.projectPhotos).where(eq(schema.projectPhotos.businessId, b.id)),
    db.select({ networks: schema.socialPosts.networks, results: schema.socialPosts.results, at: schema.socialPosts.publishedAt }).from(schema.socialPosts)
      .where(and(eq(schema.socialPosts.businessId, b.id), gte(schema.socialPosts.publishedAt, new Date(Date.now() - 60 * DAY)))),
    db.select().from(schema.socialItems).where(eq(schema.socialItems.businessId, b.id)).orderBy(desc(schema.socialItems.postedAt)).limit(300),
    db.select({ channel: schema.socialAccounts.channel, lastError: schema.socialAccounts.lastError }).from(schema.socialAccounts).where(eq(schema.socialAccounts.businessId, b.id)),
  ]);
  const postedTo = (net: string) => posts.filter((p) => p.at && p.at >= since30 && p.networks.includes(net as never) && !p.results?.[net as "google"]?.error).length;

  /* ---------------- website SEO ---------------- */
  const services = site.content.services;
  const thinServices = services.filter((s) => (s.summary || "").length < 80);
  const areas = site.content.serviceAreas;
  const captioned = photos.filter((p) => (p.caption || "").trim().length >= 8).length;
  const homeTitle = c.seo?.title || `${b.name} | ${site.content.tagline}`;
  const homeDesc = c.seo?.description || site.content.heroSubheadline || "";
  const website: Check[] = [
    { key: "domain", label: "Own domain connected", ok: Boolean(b.domain), detail: b.domain ? b.domain : "Google doesn't list preview addresses (they're hidden from search). Connect your domain.", fix: { label: "Website content", href: `${base}/social/content` } },
    ...((): Check[] => {
      const probs = snippetProblems(homeTitle, homeDesc, { city, service: mainService(b) });
      const tp = probs.filter((x) => x.startsWith("Title"));
      const dp = probs.filter((x) => !x.startsWith("Title"));
      return [
        { key: "title", label: `Home page title: ${TITLE_MIN}–${TITLE_MAX} characters with your service and city`, ok: tp.length === 0, detail: `"${homeTitle}" (${homeTitle.length} characters)${tp.length ? ` · ${tp.join(" ")}` : ""}`, fix: { label: "Generate below", href: "#seo" } },
        { key: "desc", label: `Google snippet: ${DESC_MIN}–${DESC_MAX} characters with your city and a call to action`, ok: dp.length === 0, detail: `${homeDesc.length} characters${dp.length ? ` · ${dp.join(" ")}` : ""}`, fix: { label: "Generate below", href: "#seo" } },
      ];
    })(),
    { key: "city", label: "Main city set", ok: Boolean(city), detail: city || "Used in titles, page text and Google's map listing", fix: { label: "Website content", href: `${base}/social/content` } },
    { key: "areas", label: "At least 3 service areas (each gets its own page)", ok: areas.length >= 3, detail: `${areas.length} area page${areas.length === 1 ? "" : "s"}: ${areas.map((a) => a.name).join(", ") || "none"}`, fix: { label: "Website content", href: `${base}/social/content` } },
    { key: "services", label: "At least 4 services, each with a real description", ok: services.length >= 4 && thinServices.length === 0, detail: thinServices.length ? `Short or missing descriptions: ${thinServices.map((s) => s.name).join(", ")}` : `${services.length} service pages`, fix: { label: "Website content", href: `${base}/social/content` } },
    { key: "about", label: "About text of 300+ characters", ok: (c.about || "").length >= 300, detail: `${(c.about || "").length} characters written (the default text is generic)`, fix: { label: "Website content", href: `${base}/social/content` } },
    { key: "photos", label: "6+ project photos, described", ok: photos.length >= 6 && captioned >= Math.ceil(photos.length * 0.8), detail: `${photos.length} photos, ${captioned} with a caption (captions become the image text Google reads)`, fix: { label: "Project photos", href: `${base}/social/photos` } },
    { key: "reviews", label: "3+ reviews shown on the site", ok: site.content.reviews.length >= 3, detail: `${site.content.reviews.length} on the site`, fix: { label: "Website content", href: `${base}/social/content` } },
    { key: "phone", label: "Phone number on every page", ok: Boolean(phone), detail: phone || "No phone or Twilio number set" },
    { key: "hours", label: "Business hours listed", ok: Boolean(c.hours), detail: c.hours || "Shown in the footer and to Google", fix: { label: "Website content", href: `${base}/social/content` } },
    { key: "address", label: "Business address (for local search)", ok: Boolean(c.legal?.address), detail: c.legal?.address || "Add it under Website content → Legal; it should match your Google profile exactly", fix: { label: "Website content", href: `${base}/social/content` } },
    { key: "gbplink", label: "Website links to your Google and Facebook profiles", ok: Boolean(site.content.social.google) && Boolean(site.content.social.facebook || site.content.social.instagram), detail: Object.keys(site.content.social).filter((k) => site.content.social[k]).join(", ") || "No profile links", fix: { label: "Social links", href: `${base}/social` } },
    { key: "analytics", label: "Google Analytics connected", ok: Boolean(c.analytics?.ga4), detail: c.analytics?.ga4 || "See which pages bring customers", fix: { label: "Website", href: `${base}/social` } },
    { key: "sitemap", label: "Sitemap submitted to Google Search Console", ok: null, detail: url ? `Add your site in Search Console, then submit ${url.replace(/\/$/, "")}/sitemap.xml. Search speed, page markup (business details for Google) and per-page titles are built in.` : "Once your domain is connected", fix: { label: "Open Search Console ↗", href: "https://search.google.com/search-console" } },
  ];

  /* ---------------- Google Business Profile ---------------- */
  const reviews = items.filter((i) => i.channel === "google" && i.kind === "review");
  const unreplied = reviews.filter((r) => !r.replied);
  const recent = reviews.filter((r) => r.postedAt >= since30).length;
  const avg = reviews.length ? reviews.reduce((s, r) => s + (r.rating ?? 0), 0) / reviews.filter((r) => r.rating).length : null;
  const rs = reviewSettings(b);
  const mk = marketingSettings(b);
  const googleAcc = accounts.find((a) => a.channel === "google");
  const google: Check[] = [
    { key: "connected", label: "Google Business Profile connected to Nucleus", ok: Boolean(googleAcc), detail: googleAcc ? (googleAcc.lastError ? `Connected, last update failed: ${googleAcc.lastError}` : "Reviews, calls and clicks update every morning; posts go out automatically") : googleConfigured() ? "Connect to track reviews, reply from here and post automatically" : "Ask your Nucleus admin to add the Google sign-in keys", fix: { label: "Social → Connections", href: `${base}/social/connections#accounts` } },
    { key: "reviewlink", label: "Review link set, so customers land on your Google review form", ok: Boolean(rs.link), detail: rs.link || "Get it from your profile: Ask for reviews", fix: { label: "Social → Marketing", href: `${base}/social/marketing#reviews` } },
    { key: "asks", label: "Review requests go out after every finished job", ok: rs.enabled && mk.reviews, detail: rs.enabled ? "On" : "Off: the single biggest driver of map ranking is a steady flow of new reviews", fix: { label: "Social → Marketing", href: `${base}/social/marketing#reviews` } },
  ];
  if (googleAcc) {
    google.push(
      { key: "fresh", label: "2+ new reviews in the last 30 days", ok: recent >= 2, detail: `${recent} new · ${reviews.length} total${avg ? ` · ${avg.toFixed(1)}★` : ""}` },
      { key: "replied", label: "Every review has a reply", ok: unreplied.length === 0, detail: unreplied.length ? `${unreplied.length} waiting (reply below; AI drafts one for you)` : "All answered", fix: unreplied.length ? { label: "Reply below", href: "#reviews" } : undefined },
    );
  }
  google.push({ key: "posts", label: "A profile update every week", ok: postedTo("google") >= 4, detail: `${postedTo("google")} Google post${postedTo("google") === 1 ? "" : "s"} in 30 days. Tick Google on job posts.`, fix: { label: "Posts", href: `${base}/social/posts` } });
  let googleNote: string | undefined;
  if (googleAcc) {
    try {
      const g = await googleAccess(b.id);
      const p = g ? await googleProfile(g.token, g.location) : null;
      if (p) {
        const cats = [p.categories?.primaryCategory?.displayName, ...(p.categories?.additionalCategories ?? []).map((x) => x.displayName)].filter(Boolean);
        google.push(
          { key: "gwebsite", label: "Profile website is your site", ok: Boolean(b.domain) && host(p.websiteUri) === host(b.domain), detail: p.websiteUri || "No website on the profile" },
          { key: "gphone", label: "Profile phone matches the website", ok: Boolean(phone) && digits(p.phoneNumbers?.primaryPhone) === digits(phone), detail: `${p.phoneNumbers?.primaryPhone || "none"} on Google · ${phone || "none"} on the site` },
          { key: "gdesc", label: "Profile description of 250+ characters", ok: (p.profile?.description || "").length >= 250, detail: `${(p.profile?.description || "").length} characters (suggestion below)` },
          { key: "gcats", label: "Main category plus extra categories for each service", ok: cats.length >= 2, detail: cats.join(", ") || "No categories" },
          { key: "ghours", label: "Hours set", ok: Boolean(p.regularHours?.periods?.length) },
          { key: "garea", label: "Service area set", ok: Boolean(p.serviceArea?.places?.placeInfos?.length), detail: "Add the towns you serve, same as the website" },
        );
      }
    } catch (e) {
      googleNote = `Couldn't read the profile details: ${e instanceof Error ? e.message : e}`;
    }
  } else {
    google.push({ key: "manual", label: "Profile checklist", ok: null, detail: "Website set to your domain · phone the same as the website · 250+ character description · a category for each service · hours and service area · 10+ photos. Connect Google to check these automatically." });
  }

  /* ---------------- Facebook + Instagram ---------------- */
  const ms = metaSettings(b);
  const meta = metaConnected(b);
  const fbComments = items.filter((i) => i.channel === "facebook" && i.kind === "comment" && !i.replied && i.postedAt >= since30).length;
  const facebook: Check[] = [];
  const instagram: Check[] = [];
  let fbNote: string | undefined;
  let igNote: string | undefined;
  if (meta) {
    const token = pageToken(b)!;
    try {
      const pg = await graph<{ about?: string; website?: string; phone?: string; category?: string; hours?: Record<string, string>; followers_count?: number; fan_count?: number }>(ms.pageId!, token, { params: { fields: "about,website,phone,category,hours,followers_count,fan_count" } });
      facebook.push(
        { key: "fwebsite", label: "Page website is your site", ok: Boolean(url) && host(pg.website) === host(url), detail: pg.website || "No website on the Page", fix: { label: "Fix with one click below", href: "#facebook-update" } },
        { key: "fphone", label: "Page phone matches the website", ok: Boolean(phone) && digits(pg.phone) === digits(phone), detail: `${pg.phone || "none"} on Facebook`, fix: { label: "Fix with one click below", href: "#facebook-update" } },
        { key: "fabout", label: "Short intro names your service and city", ok: Boolean(pg.about) && (!cityWord || pg.about!.toLowerCase().includes(cityWord)), detail: pg.about || "Empty", fix: { label: "Fix with one click below", href: "#facebook-update" } },
        { key: "fhours", label: "Hours set", ok: Boolean(pg.hours && Object.keys(pg.hours).length), detail: "Set in Facebook: Page settings → Contact info" },
        { key: "fcat", label: "Category set", ok: Boolean(pg.category), detail: pg.category || "None" },
      );
      fbNote = `${pg.followers_count ?? pg.fan_count ?? 0} followers`;
    } catch (e) {
      fbNote = `Couldn't read the Page: ${e instanceof Error ? e.message : e}`;
    }
    if (ms.igUserId) {
      try {
        const ig = await graph<{ biography?: string; website?: string; followers_count?: number; media_count?: number; username?: string }>(ms.igUserId, token, { params: { fields: "biography,website,followers_count,media_count,username" } });
        const bio = (ig.biography || "").toLowerCase();
        instagram.push(
          { key: "iwebsite", label: "Profile link goes to your website", ok: Boolean(url) && host(ig.website) === host(url), detail: ig.website || "No link", fix: { label: "Edit in the Instagram app", href: `https://www.instagram.com/accounts/edit/` } },
          { key: "ibio", label: "Bio says what you do, where, and how to book", ok: bio.length >= 60 && (!cityWord || bio.includes(cityWord)) && (bio.includes(trade.split(/\s/)[0]) || /clean|paint|renov|roof|plumb|landscap/.test(bio)), detail: ig.biography || "Empty (suggestion below)", fix: { label: "Suggested bio below", href: "#suggestions" } },
          { key: "igrid", label: "12+ posts on the profile", ok: (ig.media_count ?? 0) >= 12, detail: `${ig.media_count ?? 0} posts · ${ig.followers_count ?? 0} followers` },
        );
      } catch (e) {
        igNote = `Couldn't read the Instagram account: ${e instanceof Error ? e.message : e}`;
      }
    } else igNote = "Link an Instagram professional account to the Facebook Page to post and check it from here.";
  } else {
    fbNote = "Connect your Facebook Page (Social → Connections) to check it and post from here.";
    igNote = "Instagram is checked through the connected Facebook Page.";
  }
  facebook.push(
    { key: "fposts", label: "2+ posts a week", ok: postedTo("facebook") >= 8, detail: `${postedTo("facebook")} posts in 30 days from Nucleus`, fix: { label: "Posts", href: `${base}/social/posts` } },
    { key: "freply", label: "Comments answered", ok: fbComments === 0, detail: fbComments ? `${fbComments} unanswered in the last 30 days` : "None waiting" },
    { key: "freviews", label: "Facebook offered as a review site", ok: Boolean(rs.facebook), detail: rs.facebook ? "Yes" : "No" },
  );
  instagram.push(
    { key: "iposts", label: "3+ posts a week (photos and before/after)", ok: postedTo("instagram") >= 12, detail: `${postedTo("instagram")} posts in 30 days from Nucleus`, fix: { label: "Posts", href: `${base}/social/posts` } },
    { key: "iauto", label: "Job photos drafted into posts automatically", ok: mk.posts, detail: mk.posts ? "On (Marketing autopilot)" : "Off", fix: { label: "Marketing", href: `${base}/social/marketing#marketing` } },
  );

  return [
    { key: "website", title: "Website SEO", connected: Boolean(url), score: score(website), checks: website },
    { key: "google", title: "Google Business Profile", connected: Boolean(googleAcc), score: score(google), checks: google, note: googleNote },
    { key: "facebook", title: "Facebook", connected: meta, score: score(facebook), checks: facebook, note: fbNote },
    { key: "instagram", title: "Instagram", connected: meta && Boolean(ms.igUserId), score: score(instagram), checks: instagram, note: igNote },
  ];
}

/* ---------------- AI suggestions ---------------- */

export type Suggestions = {
  at: string;
  seoTitle?: string; seoDescription?: string; keywords?: string[];
  googleDescription?: string; googleCategories?: string[];
  facebookAbout?: string; instagramBio?: string;
  postIdeas?: string[];
};
const KEY = (id: string) => `optimize:${id}`;

export async function savedSuggestions(businessId: string): Promise<Suggestions | null> {
  const [row] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, KEY(businessId)));
  try { return row?.value ? (JSON.parse(row.value) as Suggestions) : null; } catch { return null; }
}

export async function writeSuggestions(b: Business): Promise<Suggestions | null> {
  const site = publicSite(b);
  const done = await db.execute(sql`select name from jobs where business_id = ${b.id} and status = 'completed' order by created_at desc limit 12`) as unknown as { name: string }[];
  const facts = [
    `Business: ${b.name}, ${b.trade}.`,
    `Main city: ${site.content.primaryCity || "unknown"}. Service areas: ${site.content.serviceAreas.map((a) => a.name).join(", ") || "none listed"}.`,
    `Services: ${site.content.services.map((s) => s.name).join(", ")}.`,
    `Phone: ${site.business.phone || "none"}. Website: ${b.domain || "not connected yet"}.`,
    site.content.yearsInBusiness ? `Years in business: ${site.content.yearsInBusiness}.` : "",
    site.content.guaranteeDays ? `Guarantee: ${site.content.guaranteeDays}-day satisfaction guarantee.` : "",
    b.site?.insured ? "Licensed and insured." : "",
    b.workflowSettings?.recurring ? "Offers weekly / every-2-weeks recurring service." : "",
    `Tagline: ${site.content.tagline}. About: ${(b.site?.about || site.content.about || "").slice(0, 600)}`,
    done.length ? `Recent finished jobs (work only, never name customers): ${done.map((j) => j.name.split(/\s+[–—-]\s+/)[0]).join("; ")}` : "",
  ].filter(Boolean).join("\n");
  const system =
    "You are a local-SEO and social media specialist for small home-services companies in Canada and the US. From the facts, write optimized profile text. " +
    "Rules: never invent facts (no prices, awards, years, review counts or claims not in the facts); plain, warm, specific language; put the main service and city early. " +
    'Reply with JSON only, no commentary: {"seoTitle": "home page title, max 60 characters, service + city + business name", ' +
    '"seoDescription": "Google snippet, 140-160 characters, with a call to action", "keywords": ["8 local search phrases customers type, e.g. service + city"], ' +
    '"googleDescription": "Google Business Profile description, 600-750 characters, no links or phone numbers", "googleCategories": ["primary Google category first, then 2-4 additional real Google Business categories"], ' +
    '"facebookAbout": "Facebook Page intro, max 255 characters", "instagramBio": "Instagram bio, max 150 characters, with line breaks as \\n, ending with how to book", ' +
    '"postIdeas": ["6 specific post ideas for the next 2 weeks, one line each, mixing before/after, tips, team and offers"]}';
  const out = parseJsonReply<Omit<Suggestions, "at">>(await aiWrite(system, facts, { maxTokens: 1800 }));
  if (!out) return null;
  const s: Suggestions = {
    at: new Date().toISOString(),
    seoTitle: out.seoTitle?.slice(0, 70), seoDescription: out.seoDescription?.slice(0, 170), keywords: out.keywords?.slice(0, 12),
    googleDescription: out.googleDescription?.slice(0, 750), googleCategories: out.googleCategories?.slice(0, 6),
    facebookAbout: out.facebookAbout?.slice(0, 255), instagramBio: out.instagramBio?.slice(0, 150), postIdeas: out.postIdeas?.slice(0, 8),
  };
  const value = JSON.stringify(s);
  await db.insert(schema.appSettings).values({ key: KEY(b.id), value }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value } });
  return s;
}

/** An AI reply to a review, in the owner's voice. */
export async function draftReviewReply(b: Business, review: { author?: string | null; rating?: number | null; text?: string | null }) {
  const first = (review.author || "").split(/\s+/)[0];
  const fallback = (review.rating ?? 5) >= 4
    ? `Thank you${first ? `, ${first}` : ""}! We really appreciate you taking the time to leave a review, and we're glad you were happy with the work. We'd love to help again anytime. – ${b.name}`
    : `Thank you for the feedback${first ? `, ${first}` : ""}. We're sorry this fell short of what you expected. Please call or text us${prettyPhone(b.phone ?? "") ? ` at ${prettyPhone(b.phone ?? "")}` : ""} so we can make it right. – ${b.name}`;
  const text = await aiWrite(
    "You reply to Google reviews for a local home-services company, as the owner. 2-4 sentences, warm and specific to what the reviewer said; thank them by first name. " +
      "Mention the service and city naturally once if it fits (it helps local search) but never stuff keywords. For 1-3 stars: apologise without arguing or sharing private details, and invite them to call or text to make it right. " +
      "Never invent facts or offer refunds or discounts. Reply with the reply text only.",
    `Business: ${b.name} (${b.trade}${publicSite(b).content.primaryCity ? `, ${publicSite(b).content.primaryCity}` : ""}). Phone: ${b.phone || "none"}.\nReviewer: ${review.author || "a customer"}. Stars: ${review.rating ?? "?"}.\nReview: ${review.text || "(no text, just a rating)"}`,
    { maxTokens: 400 },
  );
  return text || fallback;
}

/* ---------------- Google snippet ---------------- */

/** The service a snippet leads with: the first website service, else the trade. */
export function mainService(b: Business) {
  const site = publicSite(b);
  return site.content.services[0]?.name || b.trade;
}

const fit = (parts: string[], max: number) => {
  // Join as many parts as fit within max characters.
  let s = "";
  for (const p of parts) { const n = s ? `${s} ${p}` : p; if (n.length <= max) s = n; }
  return s;
};

/** A title and description built from the business details that always meets the snippet rules. */
export function templateSnippet(b: Business): { title: string; description: string } {
  const site = publicSite(b);
  const city = (site.content.primaryCity || "").split(",")[0].trim();
  const svc = mainService(b).replace(/\b\w/g, (c) => c.toUpperCase());
  const name = b.name;
  const titles = [
    city && `${svc} in ${city} | ${name}`,
    city && `${svc} ${city} | ${name}`,
    city && `${svc} in ${city}`,
    `${svc} | ${name}`,
    svc,
  ].filter(Boolean) as string[];
  let title = titles.find((t) => t.length <= TITLE_MAX) ?? titles[titles.length - 1].slice(0, TITLE_MAX);
  if (title.length < TITLE_MIN) title = `${title} | Free Quotes`.slice(0, TITLE_MAX);
  const services = site.content.services.map((s) => s.name.toLowerCase()).slice(0, 3);
  const list = services.length > 1 ? `${services.slice(0, -1).join(", ")} and ${services.at(-1)}` : services[0] || b.trade.toLowerCase();
  const areas = site.content.serviceAreas.map((a) => a.name).filter((a) => a.toLowerCase() !== city.toLowerCase()).slice(0, 2);
  const where = city ? ` in ${city}${areas.length ? ` and ${areas.join(", ")}` : ""}` : "";
  const trust = [b.site?.insured && "Fully insured.", site.content.yearsInBusiness && `${site.content.yearsInBusiness}+ years of experience.`, b.workflowSettings?.recurring && "Weekly and every-2-weeks service available.", "Friendly, reliable local team.", "Fast, honest quotes."].filter(Boolean) as string[];
  const cta = "Get a free quote today.";
  const opener = [`${name} offers ${list}${where}.`, `${name}: ${list}${city ? ` in ${city}` : ""}.`, `${svc}${city ? ` in ${city}` : ""} by ${name}.`].find((o) => o.length + cta.length + 1 <= DESC_MAX) ?? `${svc}${city ? ` in ${city}` : ""}.`;
  const description = fit([opener, ...trust.filter((t) => opener.length + t.length + cta.length + 2 <= DESC_MAX), cta].filter((p, i, a) => a.indexOf(p) === i), DESC_MAX);
  // fit() drops parts that don't fit; make sure the call to action is the last thing.
  const d = description.endsWith(cta) ? description : fit([opener, cta], DESC_MAX);
  return { title, description: d.length >= DESC_MIN ? d : fit([d.replace(cta, "").trim(), "Serving homes and businesses near you.", cta], DESC_MAX) };
}

/** Write a Google snippet that meets the rules: AI first (checked, retried once with the problems), then the template. */
export async function generateSnippet(b: Business): Promise<{ title: string; description: string; ai: boolean }> {
  const site = publicSite(b);
  const city = site.content.primaryCity || "";
  const service = mainService(b);
  const facts = [
    `Business: ${b.name}. Trade: ${b.trade}. Main service: ${service}.`,
    `Main city: ${city || "unknown"}. Also serves: ${site.content.serviceAreas.map((a) => a.name).join(", ") || "—"}.`,
    `Services: ${site.content.services.map((s) => s.name).join(", ")}.`,
    b.site?.insured ? "Licensed and insured." : "",
    site.content.yearsInBusiness ? `Years in business: ${site.content.yearsInBusiness}.` : "",
    site.content.guaranteeDays ? `${site.content.guaranteeDays}-day satisfaction guarantee.` : "",
    b.workflowSettings?.recurring ? "Offers weekly / every-2-weeks recurring service." : "",
    `Tagline: ${site.content.tagline}.`,
  ].filter(Boolean).join("\n");
  const system =
    "You write the Google search result snippet (HTML title and meta description) for a local home-services business's home page. " +
    `Title: ${TITLE_MIN}-${TITLE_MAX} characters, main service first, then the city, then " | " and the business name if it fits. ` +
    `Description: ${DESC_MIN + 20}-${DESC_MAX} characters, names the main service and the city in the first sentence, one concrete reason to choose them from the facts, ends with a short call to action like "Get a free quote today." ` +
    "Never invent facts (no prices, ratings, awards or years not given). No emoji, no ALL CAPS, no keyword stuffing. " +
    'Reply with JSON only: {"title": "...", "description": "..."}';
  let prompt = facts;
  for (let i = 0; i < 2; i++) {
    const out = parseJsonReply<{ title?: string; description?: string }>(await aiWrite(system, prompt, { maxTokens: 300, temperature: 0.4 }));
    const t = (out?.title || "").trim();
    const d = (out?.description || "").trim();
    if (!t || !d) break;
    const problems = snippetProblems(t, d, { city, service });
    if (!problems.length) return { title: t, description: d, ai: true };
    prompt = `${facts}\n\nYour last answer was:\nTitle: ${t}\nDescription: ${d}\nFix these problems: ${problems.join(" ")}`;
  }
  return { ...templateSnippet(b), ai: false };
}
