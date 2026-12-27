"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { requireBusiness } from "@/lib/session";
import { draftReviewReply, generateSnippet, writeSuggestions } from "@/lib/optimize";
import { graph, metaConnected, metaSettings, pageToken } from "@/lib/meta";
import { googleAccess } from "@/lib/social-sync";
import { googleReplyReview } from "@/lib/social-sync/google";
import { SPEND_SOURCES } from "@/lib/metrics";
import { buildWeeklyReview } from "@/lib/weekly-review";
import { autoFillSeo } from "@/lib/seo-autofill";
import { importReviews } from "@/lib/review-import";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const path = (slug: string) => revalidatePath(`/b/${slug}/social/stats`);

export async function refreshSuggestions(slug: string, _: FormState): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const s = await writeSuggestions(b);
  path(slug);
  return s ? { ok: "New suggestions written." } : { error: "The AI isn't set up or didn't answer. Check the AI key in Vercel, then try again." };
}

/** Home page title and Google snippet on the website. */
export async function saveSeo(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const title = str(form, "title").slice(0, 70);
  const description = str(form, "description").slice(0, 170);
  await db.update(schema.businesses).set({ site: { ...(b.site ?? {}), seo: { title: title || undefined, description: description || undefined } } }).where(eq(schema.businesses.id, b.id));
  path(slug);
  return { ok: "Saved. The website shows it within a minute; Google picks it up on its next visit." };
}

/** Put the website, phone and intro on the Facebook Page. */
export async function updateFacebookPage(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  if (!metaConnected(b)) return { error: "Connect the Facebook Page first (Settings → Facebook & Instagram)." };
  const fields = { website: str(form, "website"), phone: str(form, "phone"), about: str(form, "about").slice(0, 255) };
  const done: string[] = [];
  const failed: string[] = [];
  for (const [k, v] of Object.entries(fields)) {
    if (!v) continue;
    try {
      await graph(metaSettings(b).pageId!, pageToken(b)!, { method: "POST", params: { [k]: v } });
      done.push(k);
    } catch (e) {
      failed.push(`${k}: ${e instanceof Error ? e.message : e}`);
    }
  }
  path(slug);
  if (failed.length) return { error: `${done.length ? `Updated ${done.join(", ")}. ` : ""}Facebook refused ${failed.join("; ")}. You can change these on Facebook: Page → Edit details.` };
  return { ok: `Facebook Page updated: ${done.join(", ") || "nothing to change"}.` };
}

export async function draftReply(slug: string, itemId: string): Promise<string> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const [r] = await db.select().from(schema.socialItems).where(and(eq(schema.socialItems.id, itemId), eq(schema.socialItems.businessId, b.id)));
  if (!r) return "";
  return draftReviewReply(b, r);
}

export async function postReviewReply(slug: string, itemId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const text = str(form, "reply");
  if (text.length < 5) return { error: "Write a reply first." };
  const [r] = await db.select().from(schema.socialItems).where(and(eq(schema.socialItems.id, itemId), eq(schema.socialItems.businessId, b.id), eq(schema.socialItems.channel, "google")));
  if (!r) return { error: "Review not found." };
  const g = await googleAccess(b.id).catch(() => null);
  if (!g) return { error: "Google isn't connected (Social → Stats)." };
  try {
    await googleReplyReview(g.token, g.location, r.externalId, text);
  } catch (e) {
    return { error: `Google didn't accept the reply: ${e instanceof Error ? e.message : e}` };
  }
  await db.update(schema.socialItems).set({ replied: true }).where(eq(schema.socialItems.id, r.id));
  path(slug);
  return { ok: "Reply posted on Google." };
}

/** Record marketing spend for a month and channel (adds to what's there). */
export async function addSpend(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const month = str(form, "month");
  const source = str(form, "source");
  const amount = Math.round(Number(str(form, "amount").replace(/[$,\s]/g, "")) * 100);
  if (!/^\d{4}-\d{2}$/.test(month)) return { error: "Pick a month." };
  if (!SPEND_SOURCES.some(([k]) => k === source)) return { error: "Pick where the money went." };
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000_000) return { error: "Enter the amount spent, e.g. 450" };
  await db.insert(schema.marketingSpend).values({ businessId: b.id, month, source, amount, note: str(form, "note").slice(0, 200) || null });
  path(slug);
  revalidatePath(`/b/${slug}`);
  return { ok: "Saved." };
}

export async function deleteSpend(slug: string, id: string) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  await db.delete(schema.marketingSpend).where(and(eq(schema.marketingSpend.id, id), eq(schema.marketingSpend.businessId, b.id)));
  path(slug);
}

/** Build this week's marketing review now (it also runs by itself every Monday). */
export async function runReviewNow(slug: string, _: FormState): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const r = await buildWeeklyReview(b);
  path(slug);
  return { ok: r.ai ? "This week's review is ready." : "Review ready (written from rules: add an AI key in Vercel for tailored advice)." };
}

export async function setWeeklyReview(slug: string, on: boolean) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  await db.update(schema.businesses).set({ marketingSettings: { ...(b.marketingSettings ?? {}), weeklyReview: on } }).where(eq(schema.businesses.id, b.id));
  path(slug);
}

/** Write a Google snippet that meets the rules (not saved until the owner presses Save). */
export async function makeSnippet(slug: string): Promise<{ title: string; description: string; ai: boolean }> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  return generateSnippet(b);
}

/** Fill in every Website SEO item that can be written from what Nucleus knows. */
export async function fillSeo(slug: string, _: FormState): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const r = await autoFillSeo(b);
  path(slug);
  revalidatePath(`/b/${slug}/social/content`);
  const done = r.filter((x) => x.done);
  const left = r.filter((x) => !x.done);
  return { ok: [`Filled in ${done.length} item${done.length === 1 ? "" : "s"}: ${done.map((x) => `${x.item} (${x.detail})`).join(" ")}`, left.length ? `Still needs you: ${left.map((x) => `${x.item}: ${x.detail}`).join(" ")}` : ""].filter(Boolean).join("\n\n") };
}

/** Copy Google + Facebook reviews onto the website now. */
export async function importSiteReviews(slug: string, _: FormState): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const r = await importReviews(b);
  revalidatePath(`/b/${slug}/social/content`);
  path(slug);
  const found = r.google + r.facebook;
  if (!found) return { error: `No Google or Facebook reviews found yet.${r.facebookError ? ` Facebook: ${r.facebookError}.` : ""} Connect Google on Stats & optimize and Facebook under Settings → Facebook & Instagram.` };
  return { ok: `Found ${r.google} Google and ${r.facebook} Facebook reviews; ${r.shown} good ones (with text) are on your website now.${r.facebookError ? ` Facebook couldn't be read: ${r.facebookError}.` : ""}` };
}

export async function setReviewImport(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const minStars = Math.min(5, Math.max(1, Number(str(form, "minStars")) || 4));
  const off = form.get("on") !== "on";
  const nb = { ...b, site: { ...(b.site ?? {}), reviewImport: { ...(b.site?.reviewImport ?? {}), off, minStars } } };
  await db.update(schema.businesses).set({ site: nb.site }).where(eq(schema.businesses.id, b.id));
  await importReviews(nb);
  revalidatePath(`/b/${slug}/social/content`);
  return { ok: off ? "Turned off: imported reviews were taken off the website (ones you typed in stay)." : "Saved and refreshed." };
}

/** Hide one imported review from the website (it stays hidden on later imports). */
export async function hideSiteReview(slug: string, ext: string) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const ri = b.site?.reviewImport ?? {};
  const nb = { ...b, site: { ...(b.site ?? {}), reviewImport: { ...ri, hidden: [...new Set([...(ri.hidden ?? []), ext])].slice(-200) } } };
  await db.update(schema.businesses).set({ site: nb.site }).where(eq(schema.businesses.id, b.id));
  await importReviews(nb);
  revalidatePath(`/b/${slug}/social/content`);
}
