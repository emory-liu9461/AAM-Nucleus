import { and, desc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business } from "@/db/schema";
import { metaConnected, metaSettings, pageToken } from "@/lib/meta";
import { facebookReviews } from "@/lib/social-sync/meta";
import { saveItems } from "@/lib/social-sync/store";

/*
 * Website reviews straight from Google and Facebook. Google reviews come in with the daily
 * social sync (Google connected under Social → Connections); Facebook recommendations are read from
 * the connected Page. Good ones (4-5 stars with real text) are copied onto the website with the
 * reviewer's first name and last initial and where the review is from. Reviews typed in by hand
 * are kept; imported ones are refreshed each time, so a review removed on Google drops off.
 */

const MAX = 30;
export const reviewImportSettings = (b: Pick<Business, "site">) => ({ on: !b.site?.reviewImport?.off, minStars: b.site?.reviewImport?.minStars ?? 4, hidden: b.site?.reviewImport?.hidden ?? [], at: b.site?.reviewImport?.at ?? null });

const shortName = (n?: string | null) => {
  const parts = (n || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "A customer";
  return parts.length > 1 ? `${parts[0]} ${parts.at(-1)![0].toUpperCase()}.` : parts[0];
};

/** Pull Facebook recommendations now (Google ones arrive with the social sync). */
async function fetchFacebook(b: Business) {
  const acc = metaConnected(b) ? { id: metaSettings(b).pageId!, token: pageToken(b)! } : null;
  if (!acc) return { ok: false, error: "Facebook isn't connected" };
  try {
    await saveItems(b.id, "facebook", await facebookReviews(acc.id, acc.token));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function importReviews(b: Business) {
  const s = reviewImportSettings(b);
  const fb = await fetchFacebook(b);
  const rows = await db.select().from(schema.socialItems)
    .where(and(eq(schema.socialItems.businessId, b.id), eq(schema.socialItems.kind, "review"), inArray(schema.socialItems.channel, ["google", "facebook"])))
    .orderBy(desc(schema.socialItems.postedAt)).limit(300);
  const good = rows.filter((r) => (r.rating ?? 0) >= s.minStars && (r.text || "").trim().length >= 20 && !s.hidden.includes(`${r.channel}:${r.externalId}`));
  const [fresh] = await db.select({ site: schema.businesses.site }).from(schema.businesses).where(eq(schema.businesses.id, b.id));
  const site = fresh?.site ?? {};
  const manual = (site.reviews ?? []).filter((r) => !r.ext);
  const imported = s.on ? good.slice(0, MAX).map((r) => ({
    name: shortName(r.author),
    city: r.channel === "google" ? "Google review" : "Facebook review",
    text: (r.text || "").trim().slice(0, 1200),
    rating: Math.min(5, Math.max(1, r.rating ?? 5)),
    ext: `${r.channel}:${r.externalId}`,
  })) : [];
  // Best first: 5 stars, then newest (rows are already newest first). Hand-typed ones lead.
  imported.sort((a, b2) => b2.rating - a.rating);
  const reviews = [...manual, ...imported.filter((r) => !manual.some((m) => m.text === r.text))].slice(0, MAX);
  await db.update(schema.businesses).set({ site: { ...site, reviews, reviewImport: { ...(site.reviewImport ?? {}), at: new Date().toISOString() } } }).where(eq(schema.businesses.id, b.id));
  return {
    google: rows.filter((r) => r.channel === "google").length,
    facebook: rows.filter((r) => r.channel === "facebook").length,
    shown: imported.length,
    facebookError: fb.ok ? null : fb.error,
  };
}

/** Daily cron: refresh every business that hasn't turned it off. */
export async function importReviewsAll() {
  const list = await db.select().from(schema.businesses).where(eq(schema.businesses.archived, false));
  const out: Record<string, unknown> = {};
  for (const b of list) {
    if (b.site?.reviewImport?.off) continue;
    out[b.slug] = await importReviews(b).catch((e) => ({ error: String(e) }));
  }
  return out;
}
