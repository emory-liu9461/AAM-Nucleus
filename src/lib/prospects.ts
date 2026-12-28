import { and, desc, eq, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, OutreachSettings, Prospect } from "@/db/schema";
import { aiWrite, parseJsonReply } from "./ai-write";
import { businessTz, localDay } from "./calendar";
import { publicSite } from "./site-defaults";
import { siteAddress } from "./optimize";
import { apiBase } from "./test-hooks";
import { prettyPhone } from "./twilio";

/*
 * Daily prospect list: businesses that hire your trade (property managers, realtors, offices…), found
 * once a day with Google Places, for you to cold email or call. Built to stay inside Canadian rules:
 *  - Email (CASL): only an address the business publishes on its OWN website, with the page saved as
 *    proof (implied consent by conspicuous publication), never one from a directory or a page that says
 *    no unsolicited messages; each email identifies you, gives your mailing address and an easy opt-out.
 *    You send it yourself from your own mailbox (bulk email services like Postmark forbid cold email).
 *  - Calls: business numbers, made by a person (no robocalls), in the allowed hours; anyone who says
 *    "don't contact me" goes on your do-not-contact list and is never listed again.
 */

export const DEFAULT_KINDS: [RegExp, string[]][] = [
  [/paint|stain|coating/i, ["property management company", "real estate agency", "home staging company", "interior designer", "general contractor", "condominium management"]],
  [/clean|janitor|maid/i, ["property management company", "real estate agency", "vacation rental management", "dental clinic", "medical clinic", "office building management"]],
  [/roof/i, ["property management company", "real estate agency", "home inspector", "general contractor"]],
  [/landscap|lawn|garden/i, ["property management company", "condominium management", "real estate agency", "commercial plaza"]],
  [/.*/, ["property management company", "real estate agency", "general contractor", "interior designer"]],
];

/** "real estate agency" → "real estate agencies", "property management company" → "property management companies". */
const plural = (k: string) => (/(company|agency)$/i.test(k) ? k.replace(/y$/i, "ies") : /s$/i.test(k) ? k : /management$/i.test(k) ? `${k} companies` : `${k}s`);

/** Why each kind of business would hire you (for the email and the call opener). */
function angle(kind: string, trade: string) {
  const t = trade.toLowerCase();
  const k = kind.toLowerCase();
  if (/property|condo|building|plaza/.test(k)) return /clean/.test(t) ? "turnover and move-out cleans between tenants, and regular common-area cleaning" : `fast ${t} turnovers between tenants and common-area work, scheduled around residents`;
  if (/real estate|realt/.test(k)) return /clean/.test(t) ? "pre-listing and move-out deep cleans that help homes show and sell" : `quick pre-listing ${t} touch-ups that help homes show and sell`;
  if (/stag|design/.test(k)) return `reliable ${t} for your clients' projects, on your timeline`;
  if (/contractor|inspector/.test(k)) return `a dependable ${t} partner you can hand that part of the job to`;
  if (/vacation|rental/.test(k)) return "same-day turnovers between guests, with photos after each clean";
  if (/clinic|dental|medical|office/.test(k)) return "after-hours office cleaning to a clinical standard";
  return `${t} for your properties and clients`;
}

export function outreachSettings(b: Business) {
  const o: OutreachSettings = b.outreachSettings ?? {};
  const site = publicSite(b).content;
  const areas = (site.serviceAreas ?? []).map((a) => (typeof a === "string" ? a : (a as { name: string }).name)).filter(Boolean);
  const cities = (o.cities?.length ? o.cities : areas.length ? areas : site.primaryCity ? [site.primaryCity] : []).slice(0, 30);
  return {
    enabled: o.enabled ?? false,
    kinds: o.kinds?.length ? o.kinds : DEFAULT_KINDS.find(([re]) => re.test(b.trade))![1],
    cities,
    perDay: Math.min(40, Math.max(3, o.perDay ?? 12)),
    cursor: o.cursor ?? 0,
    senderName: o.senderName ?? "",
  };
}

export const placesConfigured = () => Boolean(process.env.GOOGLE_PLACES_API_KEY || process.env.GOOGLE_MAPS_API_KEY);

type Place = { id: string; displayName?: { text?: string }; formattedAddress?: string; nationalPhoneNumber?: string; internationalPhoneNumber?: string; websiteUri?: string; rating?: number; userRatingCount?: number; primaryTypeDisplayName?: { text?: string }; businessStatus?: string };

/** Google Places text search ("property management company in Whitby, ON"). Up to 20 businesses. */
export async function searchPlaces(query: string): Promise<Place[]> {
  const key = process.env.GOOGLE_PLACES_API_KEY || process.env.GOOGLE_MAPS_API_KEY;
  if (!key) throw new Error("Add GOOGLE_PLACES_API_KEY (a Google Cloud key with the Places API turned on).");
  const r = await fetch(`${apiBase("PLACES_API_BASE", "https://places.googleapis.com")}/v1/places:searchText`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json", "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": "places.id,places.displayName,places.formattedAddress,places.nationalPhoneNumber,places.internationalPhoneNumber,places.websiteUri,places.rating,places.userRatingCount,places.primaryTypeDisplayName,places.businessStatus",
    },
    body: JSON.stringify({ textQuery: query, maxResultCount: 20, regionCode: "CA" }),
    signal: AbortSignal.timeout(12000),
    cache: "no-store",
  });
  if (!r.ok) throw new Error(`Google Places: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return ((await r.json()) as { places?: Place[] }).places ?? [];
}

/* ---------- their own website: a published email, or a "no solicitation" notice ---------- */

const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|\d{1,3}(\.\d{1,3}){3}|\[.*\])$/i;
function safeUrl(u: string) {
  try {
    const url = new URL(u);
    if (!/^https?:$/.test(url.protocol) || PRIVATE_HOST.test(url.hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

async function fetchPage(url: URL): Promise<string | null> {
  try {
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; NucleusProspects/1.0)", Accept: "text/html" }, redirect: "follow", signal: AbortSignal.timeout(7000), cache: "no-store" });
    if (!r.ok || !/text\/html/i.test(r.headers.get("content-type") ?? "")) return null;
    const reader = r.body?.getReader();
    if (!reader) return null;
    let html = "", total = 0;
    while (total < 400_000) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      html += new TextDecoder().decode(value);
    }
    reader.cancel().catch(() => {});
    return html;
  } catch {
    return null;
  }
}

const NO_SOLICIT = /(no|not accept|do not send|don['’]t send)\s+(unsolicited|solicitation|commercial electronic|marketing|sales)|no solicit/i;
const JUNK_EMAIL = /\.(png|jpe?g|gif|svg|webp)$|@(example|domain|email|sentry|wixpress|sentry-next)\.|^(no-?reply|donotreply|privacy|abuse|webmaster|postmaster)@/i;

export async function findPublishedEmail(website: string): Promise<{ email: string | null; source: string | null; refused: boolean }> {
  const home = safeUrl(website);
  if (!home) return { email: null, source: null, refused: false };
  const domain = home.hostname.replace(/^www\./, "");
  const pages = [home.toString(), ...["/contact", "/contact-us", "/about"].map((p) => new URL(p, home).toString())];
  let fallback: { email: string; source: string } | null = null;
  for (const p of pages) {
    const url = safeUrl(p);
    if (!url) continue;
    const html = await fetchPage(url);
    if (!html) continue;
    const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ");
    if (NO_SOLICIT.test(text)) return { email: null, source: p, refused: true };
    const found = [...new Set([...(html.match(/mailto:([^"'?\s>]+)/gi) ?? []).map((m) => decodeURIComponent(m.slice(7))), ...(text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? [])])]
      .map((e) => e.trim().toLowerCase())
      .filter((e) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(e) && !JUNK_EMAIL.test(e));
    const own = found.find((e) => e.endsWith(`@${domain}`) || e.endsWith(`.${domain}`));
    if (own) return { email: own, source: p, refused: false };
    if (!fallback && found[0]) fallback = { email: found[0], source: p };
  }
  return { email: fallback?.email ?? null, source: fallback?.source ?? null, refused: false };
}

/* ---------- the pitch ---------- */

/** The part of every email that CASL requires: who you are, how to reach you, and how to opt out. */
export function emailFooter(b: Business, sender: string, site: string | null) {
  const c = publicSite(b).content;
  return [
    "",
    `${sender || "The team"}, ${b.name}`,
    [b.phone, b.email, site].filter(Boolean).join(" · "),
    c.legal?.address ?? "",
    "",
    `You're getting this one-time note because ${"{{name}}"} lists this address publicly for business enquiries. Not interested? Reply "unsubscribe" and we won't contact you again.`,
  ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n");
}

export async function draftPitch(b: Business, p: { name: string; kind: string; city: string | null }, sender: string, site: string | null) {
  const why = angle(p.kind, b.trade);
  const fallback = {
    subject: `${b.trade} for ${p.name}`,
    body: `Hi ${p.name} team,\n\nI run ${b.name}${p.city ? `, a local ${b.trade.toLowerCase()} company serving ${p.city}` : ""}. We help ${plural(p.kind)} with ${why}.\n\nIf you ever need a reliable ${b.trade.toLowerCase()} partner, I'd be glad to send our rates or come by for a quick walkthrough. Is there a good person to speak with?`,
  };
  const ai = parseJsonReply<{ subject?: string; body?: string }>(
    await aiWrite(
      "You write short, honest B2B cold emails for a small local home-services company in Canada. Under 110 words, plain text, no hype, no fake claims, no made-up numbers or clients. " +
        "Open with who we are, say one specific way we help this kind of business, and ask one easy question. Do not add a signature or an unsubscribe line (they're added after). " +
        'Reply with JSON only: {"subject": "under 8 words", "body": "the email"}',
      `Our business: ${b.name}, ${b.trade}${p.city ? `, serving ${p.city}` : ""}.\nTheir business: ${p.name} (${p.kind}).\nHow we help them: ${why}.\nSign-off name (don't include): ${sender || "the owner"}.`,
      { maxTokens: 400 },
    ).catch(() => null),
  );
  const subject = (ai?.subject || fallback.subject).slice(0, 120);
  const body = (ai?.body || fallback.body).slice(0, 1500);
  return { subject, body: `${body}\n${emailFooter(b, sender, site).replace("{{name}}", p.name)}`, why };
}

const callOpener = (b: Business, p: { name: string; kind: string }, sender: string) =>
  `Hi, this is ${sender || "[your name]"} from ${b.name}. I'll be quick: we do ${angle(p.kind, b.trade)}. Who looks after hiring ${b.trade.toLowerCase()} for ${p.name}? … Could I send you our rates by email? (If they say not interested or don't call: thank them and mark "Do not contact".)`;

/* ---------- the daily scan ---------- */

const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "").slice(-10);
const domainOf = (u: string | null | undefined) => { try { return u ? new URL(u).hostname.replace(/^www\./, "") : ""; } catch { return ""; } };

export async function buildProspectList(b: Business, opts: { force?: boolean; now?: Date } = {}) {
  const s = outreachSettings(b);
  if (!s.enabled && !opts.force) return { added: 0, skipped: "off" };
  if (!placesConfigured()) return { added: 0, skipped: "no Places key" };
  if (!s.cities.length) return { added: 0, skipped: "no cities: add service areas or cities" };
  const day = localDay(opts.now ?? new Date(), businessTz(b));
  const [{ n: today }] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.prospects).where(and(eq(schema.prospects.businessId, b.id), eq(schema.prospects.listDay, day)));
  if (today >= s.perDay && !opts.force) return { added: 0, skipped: "already built today" };

  // Never list again: everyone already found, do-not-contact phones/domains, and existing contacts.
  const known = await db.select({ placeId: schema.prospects.placeId, phone: schema.prospects.phone, website: schema.prospects.website, status: schema.prospects.status }).from(schema.prospects).where(eq(schema.prospects.businessId, b.id));
  const seen = new Set(known.map((k) => k.placeId));
  // The same business can turn up under two searches (a realtor that also manages rentals): one listing.
  const seenPhones = new Set(known.map((k) => digits(k.phone)).filter(Boolean));
  const seenDomains = new Set(known.map((k) => domainOf(k.website)).filter(Boolean));
  const blockedPhones = new Set(known.filter((k) => k.status === "do_not_contact").map((k) => digits(k.phone)).filter(Boolean));
  const blockedDomains = new Set(known.filter((k) => k.status === "do_not_contact").map((k) => domainOf(k.website)).filter(Boolean));
  const contactPhones = new Set((await db.select({ p: schema.contacts.phone }).from(schema.contacts).where(eq(schema.contacts.businessId, b.id))).map((c) => digits(c.p)).filter(Boolean));

  const site = await siteAddress(b).catch(() => null);
  const combos = s.kinds.flatMap((k) => s.cities.map((c) => [k, c] as const));
  let cursor = s.cursor % Math.max(1, combos.length);
  let added = 0, searched = 0;
  const want = s.perDay - (opts.force ? 0 : today);
  const started = Date.now();
  while (added < want && searched < Math.min(4, combos.length) && Date.now() - started < 200_000) {
    const [kind, city] = combos[cursor];
    cursor = (cursor + 1) % combos.length;
    searched++;
    let places: Place[] = [];
    try {
      places = await searchPlaces(`${kind} in ${city}`);
    } catch (e) {
      return { added, error: e instanceof Error ? e.message : String(e) };
    }
    const fresh = places
      .filter((p) => p.id && !seen.has(p.id) && (p.businessStatus ?? "OPERATIONAL") === "OPERATIONAL" && (p.nationalPhoneNumber || p.websiteUri))
      .filter((p) => !blockedPhones.has(digits(p.nationalPhoneNumber)) && !blockedDomains.has(domainOf(p.websiteUri)) && !contactPhones.has(digits(p.nationalPhoneNumber)))
      .filter((p) => !(digits(p.nationalPhoneNumber) && seenPhones.has(digits(p.nationalPhoneNumber))) && !(domainOf(p.websiteUri) && seenDomains.has(domainOf(p.websiteUri))))
      .slice(0, want - added + 3);
    for (const p of fresh) {
      if (added >= want) break;
      seen.add(p.id);
      if (digits(p.nationalPhoneNumber)) seenPhones.add(digits(p.nationalPhoneNumber));
      if (domainOf(p.websiteUri)) seenDomains.add(domainOf(p.websiteUri));
      const name = p.displayName?.text?.trim() || "Unknown business";
      const found = p.websiteUri ? await findPublishedEmail(p.websiteUri) : { email: null, source: null, refused: false };
      const pitch = await draftPitch(b, { name, kind, city }, s.senderName, site);
      const score = (found.email ? 3 : 0) + (p.nationalPhoneNumber ? 2 : 0) + (p.websiteUri ? 1 : 0) + Math.min(3, Math.floor((p.userRatingCount ?? 0) / 20)) - (found.refused ? 3 : 0);
      await db.insert(schema.prospects).values({
        businessId: b.id, placeId: p.id, name, kind, category: p.primaryTypeDisplayName?.text ?? null,
        phone: p.nationalPhoneNumber ? prettyPhone(p.internationalPhoneNumber ?? p.nationalPhoneNumber) : null,
        website: p.websiteUri ?? null, email: found.refused ? null : found.email, emailSource: found.source,
        address: p.formattedAddress ?? null, city, rating: p.rating ?? null, reviews: p.userRatingCount ?? null, score,
        why: found.refused ? `Their website asks for no unsolicited messages: call only. ${pitch.why}` : pitch.why,
        emailSubject: found.refused ? null : pitch.subject, emailBody: found.refused ? null : pitch.body,
        callOpener: callOpener(b, { name, kind }, s.senderName), listDay: day,
      }).onConflictDoNothing();
      added++;
    }
  }
  await db.update(schema.businesses).set({ outreachSettings: { ...(b.outreachSettings ?? {}), cursor } }).where(eq(schema.businesses.id, b.id));
  return { added, searched };
}

/** Daily cron: every business with the prospect list on. */
export async function buildProspectListsAll(now = new Date()) {
  const out: Record<string, unknown> = {};
  for (const b of await db.select().from(schema.businesses).where(and(eq(schema.businesses.archived, false), sql`(${schema.businesses.outreachSettings}->>'enabled')::boolean is true`))) {
    out[b.slug] = await buildProspectList(b, { now }).catch((e) => ({ error: String(e) }));
  }
  return out;
}

/** Today's list first (best first), then follow-ups that are due, for the Prospects page. */
export async function prospectsFor(b: Business, view: "today" | "follow_up" | "all" | "call") {
  const day = localDay(new Date(), businessTz(b));
  const base = eq(schema.prospects.businessId, b.id);
  // Call mode: today's not-yet-called and the follow-ups that are due, with a phone number.
  if (view === "call") return db.select().from(schema.prospects).where(and(base, sql`${schema.prospects.phone} is not null`, or(
    and(eq(schema.prospects.listDay, day), eq(schema.prospects.status, "new")),
    and(or(eq(schema.prospects.status, "follow_up"), eq(schema.prospects.status, "interested")), sql`coalesce(${schema.prospects.followUpOn}, '0000') <= ${day}`),
    // Emailed 3+ days ago with no answer: a call is the follow-up.
    and(eq(schema.prospects.status, "emailed"), sql`${schema.prospects.contactedAt} < now() - interval '3 days'`),
  ))).orderBy(desc(schema.prospects.score)).limit(100) as Promise<Prospect[]>;
  const where = view === "today"
    ? and(base, eq(schema.prospects.listDay, day))
    : view === "follow_up"
      ? and(base, or(eq(schema.prospects.status, "follow_up"), eq(schema.prospects.status, "interested")), sql`coalesce(${schema.prospects.followUpOn}, '0000') <= ${day}`)
      : base;
  return db.select().from(schema.prospects).where(where).orderBy(desc(schema.prospects.listDay), desc(schema.prospects.score)).limit(200) as Promise<Prospect[]>;
}

/** Calls to businesses: the CRTC's telemarketing hours (recipient's local time), shown as a reminder. */
export function callHoursNow(tz: string, now = new Date()) {
  const wd = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(now);
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(now).split(":").map(Number);
  const mins = h * 60 + m;
  const weekend = wd === "Sat" || wd === "Sun";
  const ok = weekend ? mins >= 600 && mins < 1080 : mins >= 540 && mins < 1290;
  return { ok, text: weekend ? "Weekends 10 am – 6 pm" : "Weekdays 9 am – 9:30 pm" };
}
