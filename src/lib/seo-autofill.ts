import { and, eq, isNull, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business } from "@/db/schema";
import { publicSite } from "@/lib/site-defaults";
import { bookingSettings } from "@/lib/availability";
import { aiWrite, parseJsonReply } from "@/lib/ai-write";
import { generateSnippet } from "@/lib/optimize";
import { importReviews } from "@/lib/review-import";

/*
 * "Fill in everything I can" for the Website SEO checklist. Writes only what can be written
 * honestly from what Nucleus already knows: it never invents reviews, an address, prices or
 * awards, and it never overwrites text the owner wrote (only empty or too-short fields).
 */

export type FillResult = { item: string; done: boolean; detail: string };

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ampm = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  const hh = h % 12 || 12;
  return `${hh}${m ? `:${String(m).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`;
};

/** "Mon–Fri 8am–6pm" from the booking hours (Settings → AI assistant → booking). */
export function hoursText(b: Business) {
  const s = bookingSettings(b);
  const days = [...new Set(s.days ?? [])].sort();
  if (!days.length || !s.start || !s.end) return "";
  const runs: number[][] = [];
  for (const d of days) {
    const last = runs.at(-1);
    if (last && d === last.at(-1)! + 1) last.push(d); else runs.push([d]);
  }
  const dayText = runs.map((r) => (r.length > 2 ? `${DAY[r[0]]}–${DAY[r.at(-1)!]}` : r.map((d) => DAY[d]).join(", "))).join(", ");
  return `${dayText} ${ampm(s.start)}–${ampm(s.end)}`;
}

/** City from an address like "12 Main St, Oakville, ON L6J 1A1". */
const cityFromAddress = (a?: string) => {
  const parts = (a || "").split(",").map((p) => p.trim()).filter(Boolean);
  return parts.length >= 3 ? parts[parts.length - 2] : parts.length === 2 ? parts[1].replace(/\b[A-Z]{2}\b.*$/, "").trim() : "";
};

export async function autoFillSeo(b: Business): Promise<FillResult[]> {
  const site = publicSite(b);
  const c = { ...(b.site ?? {}) };
  const out: FillResult[] = [];
  const services = site.content.services.map((s) => ({ name: s.name, summary: s.summary || "" }));
  const thin = services.filter((s) => s.summary.length < 80).map((s) => s.name);
  const photos = await db.select({ id: schema.projectPhotos.id, kind: schema.projectPhotos.kind, serviceSlug: schema.projectPhotos.serviceSlug, areaSlug: schema.projectPhotos.areaSlug })
    .from(schema.projectPhotos).where(and(eq(schema.projectPhotos.businessId, b.id), or(isNull(schema.projectPhotos.caption), sql`length(trim(${schema.projectPhotos.caption})) < 8`)));
  const jobs = await db.execute(sql`select name from jobs where business_id = ${b.id} and status = 'completed' order by created_at desc limit 12`) as unknown as { name: string }[];

  let city = site.content.primaryCity || "";
  const needCity = !c.primaryCity;
  const needAreas = (c.serviceAreas ?? []).filter(Boolean).length < 3;
  const needAbout = (c.about || "").length < 300;

  // One AI call for everything that needs writing.
  const facts = [
    `Business: ${b.name}. Trade: ${b.trade}.`,
    `Main city: ${city || "not set"}. Tagline: ${site.content.tagline}. Business address: ${c.legal?.address || "none"}.`,
    `Service areas already listed: ${(c.serviceAreas ?? []).join(", ") || "none"}.`,
    `Services: ${services.map((s) => `${s.name}${s.summary ? ` (${s.summary})` : ""}`).join("; ")}.`,
    c.insured ? "Licensed and insured." : "",
    site.content.yearsInBusiness ? `Years in business: ${site.content.yearsInBusiness}.` : "",
    site.content.guaranteeDays ? `${site.content.guaranteeDays}-day satisfaction guarantee.` : "",
    b.workflowSettings?.recurring ? "Offers weekly / every-2-weeks recurring service." : "",
    `Current about text: ${c.about || "none"}.`,
    jobs.length ? `Recent finished jobs (work type only, never name customers): ${jobs.map((j) => j.name.split(/\s+[–—-]\s+/)[0]).join("; ")}.` : "",
  ].filter(Boolean).join("\n");
  const system =
    "You write website content for a small local home-services business, for local SEO. Plain, warm, specific; never invent facts (no prices, awards, review counts, years, certifications or claims that aren't in the facts). " +
    'Reply with JSON only: {"city": "the main city this business serves, taken from the address, tagline or about text (e.g. \\"Greater Toronto Area Painters\\" -> \\"Toronto\\"); empty string if none is named", ' +
    '"serviceAreas": ["6 real cities, towns or neighbourhoods next to or inside the main city that a local business there commonly serves; empty if no city"], ' +
    `"services": {${thin.map((n) => JSON.stringify(n)).join(", ") ? `${thin.map((n) => `${JSON.stringify(n)}: "120-220 character description of what this service includes"`).join(", ")}` : ""}}, ` +
    '"about": "About-us text, 350-600 characters, first person plural, naming the city, the services and how they work with customers"}';
  const needAi = needCity || needAreas || needAbout || thin.length > 0;
  const ai = needAi ? parseJsonReply<{ city?: string; serviceAreas?: string[]; services?: Record<string, string>; about?: string }>(await aiWrite(system, facts, { maxTokens: 1500, temperature: 0.4 })) : null;

  // Main city
  if (needCity) {
    const found = cityFromAddress(c.legal?.address) || (ai?.city || "").trim();
    if (found && found.length <= 40) {
      c.primaryCity = city = found;
      out.push({ item: "Main city", done: true, detail: `Set to ${found}${c.legal?.address ? " (from your address)" : " (from your tagline / about text)"}.` });
    } else out.push({ item: "Main city", done: false, detail: "Couldn't tell your city from your details. Set it under Website content." });
  }
  // Service areas
  if (needAreas) {
    const have = (c.serviceAreas ?? []).filter(Boolean);
    const extra = (ai?.serviceAreas ?? []).map((a) => String(a).trim()).filter((a) => a && a.length <= 40 && !have.some((h) => h.toLowerCase() === a.toLowerCase()) && a.toLowerCase() !== city.toLowerCase());
    if (city && extra.length) {
      c.serviceAreas = [...have, ...extra].slice(0, 8);
      out.push({ item: "Service areas", done: true, detail: `Added ${extra.slice(0, 8 - have.length).join(", ")}. Remove any you don't serve under Website content.` });
    } else out.push({ item: "Service areas", done: false, detail: city ? "AI isn't set up, so add the towns you serve under Website content." : "Set your main city first." });
  }
  // Service descriptions
  if (thin.length) {
    const fallback = (n: string) => `${n} by ${b.name}${city ? ` in ${city}` : ""}. We plan the work with you, protect your home, keep the site tidy and finish on schedule. Free quotes.`;
    const filled: string[] = [];
    c.services = services.map((s) => {
      if (s.summary.length >= 80) return s;
      const t = (ai?.services?.[s.name] || "").trim();
      filled.push(s.name);
      return { name: s.name, summary: t.length >= 80 ? t.slice(0, 300) : fallback(s.name) };
    });
    out.push({ item: "Service descriptions", done: true, detail: `Wrote descriptions for ${filled.join(", ")}.${ai ? "" : " (Basic text: add an AI key for tailored descriptions.)"}` });
  }
  // About
  if (needAbout) {
    const t = (ai?.about || "").trim();
    const list = services.map((s) => s.name.toLowerCase()).slice(0, 4).join(", ");
    const fallback = `${b.name} is a local ${b.trade.toLowerCase()} company${city ? ` serving ${city} and nearby areas` : ""}. We offer ${list}. Every job starts with a clear, honest quote and a plan we agree on together. Our team shows up on time, protects your home, keeps you updated and cleans up before we leave. We'd love to help with your next project: get a free quote today.`;
    c.about = t.length >= 300 ? t.slice(0, 900) : fallback;
    out.push({ item: "About text", done: true, detail: `Wrote ${c.about.length} characters.${t.length >= 300 ? "" : " (Basic text: add an AI key for a tailored version.)"}` });
  }
  // Hours
  if (!c.hours) {
    const h = hoursText(b);
    if (h) { c.hours = h; out.push({ item: "Business hours", done: true, detail: `Set to ${h} (from your booking hours).` }); }
    else out.push({ item: "Business hours", done: false, detail: "No booking hours set. Add them under Website content." });
  }
  // Title and snippet (after the city and services, so they use them)
  const nb = { ...b, site: c } as Business;
  const snip = await generateSnippet(nb);
  c.seo = { title: snip.title, description: snip.description };
  out.push({ item: "Home page title and Google snippet", done: true, detail: `“${snip.title}” · ${snip.description.length}-character description.` });

  await db.update(schema.businesses).set({ site: c }).where(eq(schema.businesses.id, b.id));

  // Photo captions: say what and where, which is what Google reads as the image text.
  if (photos.length) {
    const s2 = publicSite(nb);
    const svcBySlug = new Map(s2.content.services.map((s) => [s.slug, s.name]));
    const areaBySlug = new Map(s2.content.serviceAreas.map((a) => [a.slug, a.name]));
    const main = s2.content.services[0]?.name || b.trade;
    for (const p of photos) {
      const what = (p.serviceSlug && svcBySlug.get(p.serviceSlug)) || main;
      const where = (p.areaSlug && areaBySlug.get(p.areaSlug)) || city;
      const kind = p.kind === "before" ? "Before: " : p.kind === "after" ? "After: " : "";
      const caption = `${kind}${what}${where ? ` in ${where}` : ""} by ${b.name}`.slice(0, 140);
      await db.update(schema.projectPhotos).set({ caption }).where(eq(schema.projectPhotos.id, p.id));
    }
    out.push({ item: "Photo captions", done: true, detail: `Captioned ${photos.length} photo${photos.length === 1 ? "" : "s"} (service and town). Upload more under Project photos to reach 6.` });
  }

  // Things that must come from the owner.
  if (site.content.reviews.length < 3) {
    // Pull real reviews from Google and Facebook (reads the site fresh, after the save above).
    const [fresh] = await db.select().from(schema.businesses).where(eq(schema.businesses.id, b.id));
    const r = fresh && !fresh.site?.reviewImport?.off ? await importReviews(fresh).catch(() => null) : null;
    const total = (fresh?.site?.reviews ?? []).filter((x) => !x.ext).length + (r?.shown ?? 0);
    if (r?.shown) out.push({ item: "Reviews on the site", done: total >= 3, detail: `Added ${r.shown} review${r.shown === 1 ? "" : "s"} from Google and Facebook.${total < 3 ? " Ask happy customers for more (Settings → Review requests)." : ""}` });
    else out.push({ item: "Reviews on the site", done: false, detail: "No Google or Facebook reviews with text found. Connect Google (Stats & optimize) and Facebook (Settings), and turn on review requests." });
  }
  if (!c.legal?.address) out.push({ item: "Business address", done: false, detail: "Enter it under Website content → Legal, exactly as on your Google profile." });
  if (!c.analytics?.ga4) out.push({ item: "Google Analytics", done: false, detail: "Paste your GA4 measurement ID on the Website tab." });
  return out;
}
