"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { requireBusiness } from "@/lib/session";
import { prettyPhone, toE164 } from "@/lib/twilio";
import { PARTNER_KINDS } from "@/lib/referrals";

const { contacts } = schema;

/** Add a referral partner (realtor, property manager…): a contact with a partner kind and their own referral link. */
export async function addPartner(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug);
  const name = String(form.get("name") ?? "").trim().slice(0, 80);
  const kind = String(form.get("kind") ?? "");
  if (!name) return { error: "Add their name" };
  if (!PARTNER_KINDS.some(([k]) => k === kind)) return { error: "Pick what kind of partner they are" };
  const email = String(form.get("email") ?? "").trim().toLowerCase().slice(0, 120) || null;
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "That email doesn't look right" };
  const rawPhone = String(form.get("phone") ?? "").trim();
  const phone = rawPhone ? toE164(rawPhone) : null;
  if (rawPhone && !phone) return { error: "That phone number doesn't look right" };
  const [first, ...rest] = name.split(/\s+/);
  const company = String(form.get("company") ?? "").trim().slice(0, 80);
  await db.insert(contacts).values({
    businessId: b.id, firstName: first, lastName: rest.join(" "), email, phone: phone ? prettyPhone(phone) : null,
    source: "referral", partnerKind: kind, notes: company ? `Company: ${company}` : null,
  });
  revalidatePath(`/b/${slug}/contacts`);
  return { ok: `Added ${name}. Open them to copy their referral link.` };
}

/** Mark or unmark a contact as a referral partner. */
export async function setPartnerKind(slug: string, contactId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug);
  const kind = String(form.get("kind") ?? "");
  const value = PARTNER_KINDS.some(([k]) => k === kind) ? kind : null;
  await db.update(contacts).set({ partnerKind: value }).where(and(eq(contacts.id, contactId), eq(contacts.businessId, b.id)));
  revalidatePath(`/b/${slug}/contacts`, "layout");
  return { ok: value ? "Saved as a referral partner" : "No longer a referral partner" };
}
