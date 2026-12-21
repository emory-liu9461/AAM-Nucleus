"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, sql } from "drizzle-orm";
import { headers } from "next/headers";
import type { WalkOffer } from "@/db/schema";
import { atLocal, businessTz } from "@/lib/calendar";
import { appBase, toE164, twilioConfigured } from "@/lib/twilio";
import { phoneSettings, sendBusinessSms, smsConversation } from "@/lib/sms";
import { emailConversation, emailSettings, postmarkConfigured, sendBusinessEmail } from "@/lib/email";
import { greetingName } from "@/lib/names";
import { newOfferToken } from "@/lib/walk-offer";
import { readIntoScope } from "@/lib/intake-scope";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { requireBusiness } from "@/lib/session";
import { parseWalkFields } from "@/lib/job-scope";

/** The owner's walkthrough: the questions asked and measured in each area, the quick-pick tasks and the area hint. */
export async function saveWalkSetup(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  if (form.get("reset") === "on") {
    await db.update(schema.businesses).set({ walkSetup: null }).where(eq(schema.businesses.id, b.id));
    revalidatePath(`/b/${slug}`, "layout");
    return { ok: `Back to the ${b.trade.toLowerCase()} walkthrough.` };
  }
  const fields = parseWalkFields(String(form.get("fields") ?? ""));
  if (!fields.length) return { error: "Add at least one question, or tick “Go back to the defaults”." };
  const tasks = String(form.get("tasks") ?? "").split("\n").map((t) => t.trim().slice(0, 120)).filter(Boolean).slice(0, 40);
  const areaHint = String(form.get("areaHint") ?? "").trim().slice(0, 120) || undefined;
  await db.update(schema.businesses).set({ walkSetup: { fields, tasks, areaHint, updatedAt: new Date().toISOString() } }).where(eq(schema.businesses.id, b.id));
  revalidatePath(`/b/${slug}`, "layout");
  return { ok: `Walkthrough saved: ${fields.length} question${fields.length === 1 ? "" : "s"} per area.` };
}

/**
 * Step 1 for a new request: offer the customer up to three walkthrough times and pick who walks it (staff or
 * a third-party provider's crew card). The customer picks one on /v/<token> and it's booked as a site visit.
 */
export async function offerWalkTimes(slug: string, leadId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user } = await requireBusiness(slug);
  const [row] = await db.select({ lead: schema.leads, c: schema.contacts }).from(schema.leads).innerJoin(schema.contacts, eq(schema.contacts.id, schema.leads.contactId)).where(and(eq(schema.leads.id, leadId), eq(schema.leads.businessId, b.id)));
  if (!row) return { error: "Request not found." };
  const { lead, c } = row;
  const tz = businessTz(b);
  const slots: { start: string; end: string }[] = [];
  for (const i of [0, 1, 2]) {
    const date = String(form.get(`date${i}`) ?? "");
    if (!date) continue;
    const from = String(form.get(`start${i}`) ?? "");
    const to = String(form.get(`end${i}`) ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(from) || !/^\d{2}:\d{2}$/.test(to)) return { error: `Time ${i + 1}: pick a date, a start and an end.` };
    const s = atLocal(date, from, tz);
    const e = atLocal(date, to, tz);
    if (e <= s) return { error: `Time ${i + 1}: the end must be after the start.` };
    if (s <= new Date()) return { error: `Time ${i + 1} is in the past.` };
    slots.push({ start: s.toISOString(), end: e.toISOString() });
  }
  if (!slots.length) return { error: "Offer at least one time." };
  const team = [...new Set(form.getAll("team").map(String).filter((v) => /^[0-9a-f-]{36}$/.test(v)))].slice(0, 10);
  const valid = team.length ? await db.select({ id: schema.staffMembers.id }).from(schema.staffMembers).where(and(eq(schema.staffMembers.businessId, b.id), inArray(schema.staffMembers.id, team))) : [];
  if (!valid.length) return { error: "Pick who walks the job (a worker or a third-party provider)." };
  const offer: WalkOffer = {
    token: lead.walkOffer && !lead.walkOffer.picked ? lead.walkOffer.token : newOfferToken(),
    slots: slots.sort((x, y) => x.start.localeCompare(y.start)),
    team: valid.map((v) => v.id),
    notes: String(form.get("notes") ?? "").trim().slice(0, 2000) || undefined,
    sentAt: new Date().toISOString(),
    sentById: user.id,
    sentByName: user.name,
    via: [],
  };
  const link = `${appBase(await headers())}/v/${offer.token}`;
  const named = greetingName(c);
  const text = `Hi ${named}, thanks for reaching out to ${b.name}! We'd like to come by to see the job and go over what you need before we quote. ${slots.length === 1 ? "Does this time work for you" : "Which of these times works for you"}? Pick one here: ${link}`;
  const problems: string[] = [];
  const phone = toE164(c.phone);
  if (form.get("sms") === "on" && phone && !c.smsOptOut && phoneSettings(b).number && twilioConfigured()) {
    const conv = await smsConversation(b, phone, c, lead.id);
    const r = await sendBusinessSms(b, phone, text, { conversationId: conv.id, contactId: c.id, author: "staff", sentById: user.id });
    if ("error" in r && r.error) problems.push(r.error);
    else offer.via.push("text");
  }
  if (form.get("email") === "on" && c.email && emailSettings(b).fromAddress && postmarkConfigured()) {
    const conv = await emailConversation(b, c.email.toLowerCase(), c, lead.id);
    const r = await sendBusinessEmail(b, c.email, `Pick a time for us to see your job: ${b.name}`, text, { conversationId: conv.id, contactId: c.id, author: "staff", sentById: user.id });
    if ("error" in r && r.error) problems.push(r.error);
    else offer.via.push("email");
  }
  if (!offer.via.length) offer.via.push("link");
  await db.update(schema.leads).set({ walkOffer: offer, ...(lead.stage === "new" ? { stage: "contacted" as const } : {}) }).where(eq(schema.leads.id, lead.id));
  revalidatePath(`/b/${slug}`, "layout");
  const how = offer.via.includes("link") ? "Copy the link below and send it to them yourself" : `Sent by ${offer.via.join(" and ")}`;
  return { ok: `${how}. When they pick a time it's booked with the team you chose.${problems.length ? ` Not sent: ${problems.join("; ")}.` : ""}` };
}

/** Take the offered times back (the customer called and booked, or the times no longer work). */
export async function cancelWalkOffer(slug: string, leadId: string) {
  const { business: b } = await requireBusiness(slug);
  await db.update(schema.leads).set({ walkOffer: null }).where(and(eq(schema.leads.id, leadId), eq(schema.leads.businessId, b.id), sql`${schema.leads.walkOffer}->'picked' is null`));
  revalidatePath(`/b/${slug}`, "layout");
}

/** Read the customer's messages, chats and voicemail transcripts into the request's draft job description now. */
export async function readIntakeNow(slug: string, leadId: string, _: FormState, _form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug);
  const r = await readIntoScope(b, leadId, { force: true });
  revalidatePath(`/b/${slug}`, "layout");
  if (r.skipped) return { error: r.skipped };
  return r.found ? { ok: `Found ${r.found} detail${r.found === 1 ? "" : "s"} about the job in what they said.` } : { ok: "Read their messages: nothing about the job's details yet." };
}
