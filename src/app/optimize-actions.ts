"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { requireBusiness } from "@/lib/session";
import { draftReviewReply, writeSuggestions } from "@/lib/optimize";
import { graph, metaConnected, metaSettings, pageToken } from "@/lib/meta";
import { googleAccess } from "@/lib/social-sync";
import { googleReplyReview } from "@/lib/social-sync/google";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const path = (slug: string) => revalidatePath(`/b/${slug}/social/optimize`);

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
