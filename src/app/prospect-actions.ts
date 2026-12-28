"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import type { OutreachSettings, Prospect } from "@/db/schema";
import { requireBusiness } from "@/lib/session";
import { buildProspectList, draftPitch, outreachSettings } from "@/lib/prospects";
import { siteAddress } from "@/lib/optimize";

const { prospects, businesses, contacts } = schema;
const refresh = (slug: string) => revalidatePath(`/b/${slug}/social/prospects`);
const lines = (v: FormDataEntryValue | null) => String(v ?? "").split(/\n|,(?![^(]*\))/).map((l) => l.trim()).filter(Boolean);

export async function saveOutreachSettings(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const perDay = Number(form.get("perDay"));
  const settings: OutreachSettings = {
    ...(b.outreachSettings ?? {}),
    enabled: form.get("enabled") === "on",
    kinds: lines(form.get("kinds")).slice(0, 12),
    cities: lines(form.get("cities")).slice(0, 30),
    perDay: Number.isFinite(perDay) ? Math.min(40, Math.max(3, Math.round(perDay))) : 12,
    senderName: String(form.get("senderName") ?? "").trim().slice(0, 60) || undefined,
  };
  await db.update(businesses).set({ outreachSettings: settings }).where(eq(businesses.id, b.id));
  refresh(slug);
  return { ok: settings.enabled ? "Saved. A new list is built every morning." : "Saved. The daily list is off." };
}

export async function buildProspectsNow(slug: string, _: FormState): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const r = await buildProspectList(b, { force: true });
  refresh(slug);
  if ("error" in r && r.error) return { error: String(r.error) };
  if ("skipped" in r && r.skipped) return { error: `Not built: ${r.skipped}.` };
  return { ok: `Found ${r.added} new prospect${r.added === 1 ? "" : "s"}.` };
}

async function own(slug: string, id: string) {
  const { business: b, user } = await requireBusiness(slug, "manage_business");
  const [p] = await db.select().from(prospects).where(and(eq(prospects.id, id), eq(prospects.businessId, b.id)));
  if (!p) throw new Error("Prospect not found");
  return { b, p, user };
}

/** Called, emailed, follow up on a date, interested, not interested, do not contact. */
export async function setProspectStatus(slug: string, id: string, _: FormState, form: FormData): Promise<FormState> {
  const { p } = await own(slug, id);
  const status = String(form.get("status") ?? "") as Prospect["status"];
  if (!["new", "emailed", "called", "follow_up", "interested", "not_interested", "do_not_contact"].includes(status)) return { error: "Pick what happened" };
  const note = String(form.get("note") ?? "").trim().slice(0, 500);
  const followUpOn = String(form.get("followUpOn") ?? "").match(/^\d{4}-\d{2}-\d{2}$/)?.[0] ?? null;
  const stamp = new Date().toISOString().slice(0, 10);
  await db.update(prospects).set({
    status, followUpOn: status === "follow_up" || status === "interested" ? followUpOn : null,
    contactedAt: ["emailed", "called", "follow_up", "interested", "not_interested", "do_not_contact"].includes(status) ? new Date() : p.contactedAt,
    notes: note ? [p.notes, `${stamp}: ${note}`].filter(Boolean).join("\n") : p.notes,
    // Do not contact: drop the address too, so it can't be emailed by mistake.
    ...(status === "do_not_contact" ? { emailBody: null, emailSubject: null } : {}),
    updatedAt: new Date(),
  }).where(eq(prospects.id, id));
  refresh(slug);
  return { ok: status === "do_not_contact" ? "On your do-not-contact list: they won't be listed again." : "Saved" };
}

/** Edit the suggested email. */
export async function saveProspectEmail(slug: string, id: string, _: FormState, form: FormData): Promise<FormState> {
  await own(slug, id);
  const subject = String(form.get("subject") ?? "").trim().slice(0, 150);
  const body = String(form.get("body") ?? "").trim().slice(0, 4000);
  if (!/unsubscribe/i.test(body)) return { error: "Keep the opt-out line (\"Reply unsubscribe…\"): Canada's anti-spam law requires it." };
  await db.update(prospects).set({ emailSubject: subject, emailBody: body, updatedAt: new Date() }).where(eq(prospects.id, id));
  refresh(slug);
  return { ok: "Email saved" };
}

/** A fresh suggestion for the email. */
export async function redraftProspectEmail(slug: string, id: string, _: FormState): Promise<FormState> {
  const { b, p } = await own(slug, id);
  if (!p.email || p.status === "do_not_contact") return { error: "No published email to write to." };
  const pitch = await draftPitch(b, { name: p.name, kind: p.kind, city: p.city }, outreachSettings(b).senderName, await siteAddress(b).catch(() => null));
  await db.update(prospects).set({ emailSubject: pitch.subject, emailBody: pitch.body, updatedAt: new Date() }).where(eq(prospects.id, id));
  refresh(slug);
  return { ok: "New suggestion written" };
}

const PARTNER: [RegExp, string][] = [[/property|condo|building|plaza|rental/i, "property_manager"], [/real estate|realt/i, "realtor"], [/stag|design/i, "designer"], [/contractor|inspector/i, "contractor"]];

/** Interested: becomes a contact (a referral partner with their own link) with a lead to follow. */
export async function convertProspect(slug: string, id: string, _: FormState): Promise<FormState> {
  const { b, p } = await own(slug, id);
  if (p.contactId) return { ok: "Already a contact" };
  const [c] = await db.insert(contacts).values({
    businessId: b.id, firstName: p.name, lastName: "", email: p.email, phone: p.phone, address: p.address, city: p.city,
    source: "other", partnerKind: PARTNER.find(([re]) => re.test(p.kind))?.[1] ?? "other",
    notes: [`From the prospect list (${p.kind}).`, p.website && `Website: ${p.website}`, p.notes].filter(Boolean).join("\n"),
  }).returning({ id: contacts.id });
  await db.insert(schema.leads).values({ businessId: b.id, contactId: c.id, title: `${p.name}: outreach`, source: "other", notes: p.notes ?? null });
  await db.update(prospects).set({ status: "converted", contactId: c.id, updatedAt: new Date() }).where(eq(prospects.id, id));
  refresh(slug);
  revalidatePath(`/b/${slug}/contacts`);
  return { ok: "Added to Contacts as a referral partner, with a lead to follow up." };
}

/** Pressed a send button (Gmail / Outlook / mail app): mark it emailed. */
export async function markProspectEmailed(slug: string, id: string) {
  const { p } = await own(slug, id);
  if (["new", "called"].includes(p.status)) await db.update(prospects).set({ status: "emailed", contactedAt: new Date(), updatedAt: new Date() }).where(eq(prospects.id, id));
  refresh(slug);
}

/** Call mode: what happened on this call, then the next prospect loads. */
export async function callOutcome(slug: string, id: string, form: FormData) {
  const status = String(form.get("status") ?? "");
  const f = new FormData();
  const note = String(form.get("note") ?? "").trim();
  const map: Record<string, [string, string]> = {
    no_answer: ["called", "No answer / left a message"],
    interested: ["interested", "Interested"],
    follow_up: ["follow_up", "Follow up"],
    not_interested: ["not_interested", "Not interested"],
    do_not_contact: ["do_not_contact", "Asked not to be contacted"],
  };
  const m = map[status];
  if (!m) return;
  f.set("status", m[0]);
  f.set("note", [m[1], note].filter(Boolean).join(": "));
  const days = status === "no_answer" ? 2 : status === "follow_up" ? 7 : status === "interested" ? 1 : 0;
  const picked = String(form.get("followUpOn") ?? "");
  const due = /^\d{4}-\d{2}-\d{2}$/.test(picked) ? picked : days ? new Date(Date.now() + days * 864e5).toISOString().slice(0, 10) : "";
  // No answer: try again in two days (a follow-up), unless it's already been tried twice.
  if (status === "no_answer") {
    const { p } = await own(slug, id);
    const tries = (p.notes ?? "").split("\n").filter((l) => l.includes("No answer")).length;
    if (tries < 2) f.set("status", "follow_up");
  }
  if (due) f.set("followUpOn", due);
  await setProspectStatus(slug, id, null, f);
}
