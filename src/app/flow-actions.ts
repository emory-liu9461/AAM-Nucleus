"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { requireBusiness } from "@/lib/session";
import { flowSettings, sendMorningBriefs, weatherCheck } from "@/lib/flow-daily";
import { messageContact } from "@/app/actions";
import { lastChannel } from "@/lib/today";

/** Settings → Alerts: the morning brief (email, and a text if wanted) and the weather check. */
export async function saveFlowSettings(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const fs = flowSettings(b);
  await db.update(schema.businesses).set({ flowSettings: { ...fs, brief: { ...fs.brief, off: form.get("brief") !== "on", sms: form.get("briefSms") === "on" }, weather: { off: form.get("weather") !== "on" } } }).where(eq(schema.businesses.id, b.id));
  revalidatePath(`/b/${slug}/settings`);
  return { ok: "Saved." };
}

export async function sendBriefNow(slug: string, _: FormState): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const r = await sendMorningBriefs({ force: b.id });
  const msg = r[b.slug] ?? "not sent";
  return msg.startsWith("error") ? { error: msg } : { ok: msg === "sent 0" ? "Brief built, but no email or text could go (check the alert list and email settings)." : `Brief ${msg.replace("sent", "sent to")} on the alert list.` };
}

export async function checkWeatherNow(slug: string, _: FormState): Promise<FormState> {
  const { business: b } = await requireBusiness(slug);
  const r = await weatherCheck(b);
  revalidatePath(`/b/${slug}`, "layout");
  return { ok: `Checked ${r.checked} outdoor job${r.checked === 1 ? "" : "s"} in the next 3 days: ${r.flagged ? `${r.flagged} with a weather warning` : "no warnings"}.` };
}

/** The warning's been dealt with: off Today until the forecast changes. */
export async function weatherSeen(slug: string, jobId: string) {
  const { business: b } = await requireBusiness(slug);
  await db.update(schema.jobs).set({ weatherAlertSeenAt: new Date() }).where(and(eq(schema.jobs.id, jobId), eq(schema.jobs.businessId, b.id)));
  revalidatePath(`/b/${slug}`, "layout");
}

/** Tell the customer about the forecast (by the way they last heard from us), and mark the warning seen. */
export async function weatherTellCustomer(slug: string, jobId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug);
  const [j] = await db.select().from(schema.jobs).where(and(eq(schema.jobs.id, jobId), eq(schema.jobs.businessId, b.id)));
  if (!j) return { error: "Job not found." };
  const [c] = await db.select().from(schema.contacts).where(eq(schema.contacts.id, j.contactId));
  const channel = (await lastChannel(j.contactId)) ?? (c?.phone && !c.smsOptOut ? "sms" : "email");
  const r = await messageContact(slug, j.contactId, j.leadId, channel, null, form);
  if (r && "error" in r && r.error) return r;
  await db.update(schema.jobs).set({ weatherAlertSeenAt: new Date() }).where(eq(schema.jobs.id, j.id));
  revalidatePath(`/b/${slug}`, "layout");
  return { ok: `${channel === "sms" ? "Text" : "Email"} sent. Move the days on the plan or drag the booking on the Schedule.` };
}
