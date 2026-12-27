"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { requireBusiness } from "@/lib/session";
import { toE164 } from "@/lib/twilio";
import { removeTestCustomers, testSettings } from "@/lib/test-mode";

const text = (form: FormData, k: string) => String(form.get(k) ?? "").trim();
const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

/** Test mode on or off, and where test emails and texts go. */
export async function saveTestSettings(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const on = form.get("on") === "on";
  const email = text(form, "email");
  const phoneIn = text(form, "phone");
  const phone = phoneIn ? toE164(phoneIn) : "";
  if (email && !isEmail(email)) return { error: "Check the test email." };
  if (phoneIn && !phone) return { error: "Check the test phone number." };
  const next = { on, email: email || undefined, phone: phone || undefined };
  const t = testSettings({ ...b, testSettings: next });
  if (on && !t.email && !t.phone) return { error: "Add a test email or phone so customer messages have somewhere to go." };
  await db.update(schema.businesses).set({ testSettings: next }).where(eq(schema.businesses.id, b.id));
  revalidatePath(`/b/${slug}`, "layout");
  return { ok: on ? `Test mode is on: customer emails go to ${t.email || "(no email set, so emails aren't sent)"} and texts to ${t.phone || "(no phone set, so texts aren't sent)"}.` : "Test mode is off: emails and texts go to customers again." };
}

/** A pretend customer with your own email and phone, to walk through quote → job → invoice → review. */
export async function addTestCustomer(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user } = await requireBusiness(slug);
  const t = testSettings(b);
  const email = text(form, "email") || t.email || user.email;
  const phone = toE164(text(form, "phone") || t.phone) ?? null;
  if (email && !isEmail(email)) return { error: "Check the email." };
  const [first, ...rest] = (text(form, "name") || "Test Customer").split(/\s+/);
  const [c] = await db.insert(schema.contacts).values({
    businessId: b.id, firstName: first, lastName: rest.join(" "), email: email || null, phone,
    address: text(form, "address") || null, city: text(form, "city") || null, source: "other", notes: "Test customer (not real)",
  }).returning({ id: schema.contacts.id });
  const [l] = await db.insert(schema.leads).values({
    businessId: b.id, contactId: c.id, title: text(form, "title") || `Test ${b.trade.toLowerCase()} request`, source: "other",
    notes: text(form, "notes") || null, createdById: user.id, isTest: true,
  }).returning({ id: schema.leads.id });
  revalidatePath(`/b/${slug}`, "layout");
  redirect(`/b/${slug}/leads/${l.id}`);
}

/** Mark a request as a test (e.g. one you sent through your own website) or as real. */
export async function setLeadTest(slug: string, leadId: string, on: boolean) {
  const { business: b } = await requireBusiness(slug);
  await db.update(schema.leads).set({ isTest: on }).where(and(eq(schema.leads.id, leadId), eq(schema.leads.businessId, b.id)));
  revalidatePath(`/b/${slug}`, "layout");
}

export async function removeTestCustomersAction(slug: string, _: FormState): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const n = await removeTestCustomers(b);
  revalidatePath(`/b/${slug}`, "layout");
  return { ok: n ? `Removed ${n} test customer${n === 1 ? "" : "s"} and everything made for them.` : "There are no test customers." };
}
