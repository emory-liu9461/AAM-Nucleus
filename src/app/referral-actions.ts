"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import type { ReferralSettings } from "@/db/schema";
import { requireBusiness } from "@/lib/session";
import { referralSettings, rewardFor, rewardText } from "@/lib/referrals";

/** Settings → Referral rewards. */
export async function updateReferralSettings(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const kind = form.get("kind") === "amount" ? "amount" : "percent";
  const value = Number(String(form.get("value") ?? "").replace(/[$,%\s]/g, ""));
  if (!Number.isFinite(value) || value <= 0) return { error: "Enter the discount (a percent, or dollars off)." };
  if (kind === "percent" && value > 50) return { error: "Keep a percent discount at 50% or less." };
  const enabled = form.get("enabled") === "on";
  const settings: ReferralSettings = { enabled, kind, value: Math.round(value * 100) / 100, message: String(form.get("message") ?? "").trim().slice(0, 400) || undefined };
  await db.update(schema.businesses).set({ referralSettings: settings }).where(eq(schema.businesses.id, b.id));
  revalidatePath(`/b/${slug}`, "layout");
  const next = { ...b, referralSettings: settings };
  return { ok: enabled ? `Referral rewards are on: ${rewardText(rewardFor(next))} the next job for each referral that becomes a job.${b.formEnabled ? "" : " Turn on the quote request form (Website) so customers' referral links work."}` : "Referral rewards are off." };
}

/** On a request: the customer who referred it (or nobody). */
export async function setReferredBy(slug: string, leadId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug);
  const id = String(form.get("referredById") ?? "");
  const [lead] = await db.select().from(schema.leads).where(and(eq(schema.leads.id, leadId), eq(schema.leads.businessId, b.id)));
  if (!lead) return { error: "Request not found." };
  let referredById: string | null = null;
  if (id) {
    const [c] = /^[0-9a-f-]{36}$/.test(id) ? await db.select({ id: schema.contacts.id }).from(schema.contacts).where(and(eq(schema.contacts.id, id), eq(schema.contacts.businessId, b.id))) : [];
    if (!c) return { error: "Pick a customer." };
    if (c.id === lead.contactId) return { error: "A customer can't refer themselves." };
    referredById = c.id;
  }
  await db.update(schema.leads).set({ referredById, ...(referredById && lead.source !== "referral" ? { source: "referral" as const } : {}) }).where(eq(schema.leads.id, lead.id));
  revalidatePath(`/b/${slug}`, "layout");
  const s = referralSettings(b);
  return { ok: referredById ? `Saved.${s.enabled ? ` They get ${rewardText(rewardFor(b))} their next job once this becomes a job.` : " Referral rewards are off (Settings)."}` : "Saved: not referred." };
}
