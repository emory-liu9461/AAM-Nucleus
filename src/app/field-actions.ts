"use server";

import { autoQuoteLater } from "@/lib/auto-quote";
import { mediaFor } from "@/lib/lead-media";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, or } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { fieldWork, greetName, myStaffIds } from "@/lib/field";
import { businessTz, fmtYmd, occurrences } from "@/lib/calendar";
import { postTeamNote } from "@/lib/team-chat";
import { sendOnTheWay } from "@/lib/workflow";
import { phoneSettings, sendBusinessSms, smsConversation } from "@/lib/sms";
import { emailConversation, sendBusinessEmail } from "@/lib/email";
import { appBase, startTwilioCall, toE164, twilioConfigured } from "@/lib/twilio";
import { headers } from "next/headers";
import { allow } from "@/lib/rate-limit";
import { isCrew, requireSession } from "@/lib/session";
import { WALK_ITEMS, walkItemLabel } from "@/lib/job-walk";
import type { JobScope, JobWalk } from "@/db/schema";
import { parseAreas, scopeFilled, standardReady, taskCount, walkthrough } from "@/lib/job-scope";
import { visualFor } from "@/lib/visuals";

/**
 * Text or email the customer from the field app, from the business number/address. The message is
 * filed under this job (its request), so the office sees it in Messages and on the lead.
 */
export async function fieldMessageCustomer(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user, job, lead, contact: c } = await fieldWork(id);
  const jobId = id;
  const via = String(form.get("via") ?? "sms");
  const body = String(form.get("body") ?? "").trim().slice(0, via === "sms" ? 1500 : 20000);
  if (!body) return { error: "Type a message first." };
  const leadId = lead?.id ?? null;
  if (via === "sms") {
    const phone = toE164(c.phone);
    if (!phone) return { error: "This customer has no valid phone number." };
    const conv = await smsConversation(b, phone, c, leadId);
    const r = await sendBusinessSms(b, phone, body, { conversationId: conv.id, contactId: c.id, author: "staff", sentById: user.id, leadId });
    await db.update(schema.chatConversations).set({ aiPaused: true }).where(eq(schema.chatConversations.id, conv.id));
    revalidatePath(`/field/${jobId}`);
    return "error" in r && r.error ? { error: r.error } : { ok: `Text sent from ${b.name}.` };
  }
  if (!c.email) return { error: "This customer has no email address." };
  const conv = await emailConversation(b, c.email.toLowerCase(), c, leadId);
  const r = await sendBusinessEmail(b, c.email, `${job?.name ?? lead?.title ?? "Your project"}: update from ${b.name}`, body, { conversationId: conv.id, contactId: c.id, author: "staff", sentById: user.id, leadId });
  await db.update(schema.chatConversations).set({ aiPaused: true }).where(eq(schema.chatConversations.id, conv.id));
  revalidatePath(`/field/${jobId}`);
  return "error" in r && r.error ? { error: r.error } : { ok: `Email sent from ${b.name}.` };
}

/**
 * "On my way" from the field app. For a job this is the customer workflow message (with the crew and
 * the project page link); for a site visit it's a short text from the business number.
 */
export async function fieldOnTheWay(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user, job, lead, contact: c } = await fieldWork(id);
  const eta = Number(form.get("eta"));
  const mins = Number.isFinite(eta) && eta > 0 && eta < 600 ? Math.round(eta) : null;
  if (job) {
    const r = await sendOnTheWay(b, job.id, mins, user.id);
    revalidatePath(`/field/${id}`);
    if (!("channels" in r)) return { error: (r as { error?: string }).error ?? "Not sent" };
    return r.channels.length ? { ok: "The customer was told you're on the way." } : { error: `Not sent: ${r.error ?? "no phone or email"}` };
  }
  const phone = toE164(c.phone);
  if (!phone) return { error: "This customer has no valid phone number." };
  const body = `Hi ${greetName(c)}, this is ${user.name.split(" ")[0]} from ${b.name}. I'm on my way for your site visit${mins ? `, see you in about ${mins} minutes` : ""}.`;
  const conv = await smsConversation(b, phone, c, lead?.id ?? null);
  const r = await sendBusinessSms(b, phone, body, { conversationId: conv.id, contactId: c.id, author: "staff", sentById: user.id, leadId: lead?.id ?? null });
  revalidatePath(`/field/${id}`);
  return "error" in r && r.error ? { error: r.error } : { ok: "The customer was texted that you're on the way." };
}

/** Running behind: a quick heads-up text, so the customer isn't left waiting and wondering. */
export async function fieldRunningLate(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user, lead, contact: c } = await fieldWork(id);
  const mins = Math.min(240, Math.max(5, Math.round(Number(form.get("late")) || 30)));
  const phone = toE164(c.phone);
  if (!phone) return { error: "This customer has no valid phone number." };
  if (c.smsOptOut) return { error: "This customer opted out of texts. Call them instead." };
  const body = `Hi ${greetName(c)}, this is ${user.name.split(" ")[0]} from ${b.name}. Sorry, we're running about ${mins} minutes behind today. We'll be there as soon as we can.`;
  const conv = await smsConversation(b, phone, c, lead?.id ?? null);
  const r = await sendBusinessSms(b, phone, body, { conversationId: conv.id, contactId: c.id, author: "staff", sentById: user.id, leadId: lead?.id ?? null });
  revalidatePath(`/field/${id}`);
  return "error" in r && r.error ? { error: r.error } : { ok: `The customer was texted that you're about ${mins} minutes behind.` };
}

/** Show or hide a walkthrough photo or video on the customer's quote. */
export async function setMediaOnQuote(id: string, on: boolean) {
  const s = await requireSession();
  const r = await mediaFor(s, id);
  if (!r) return;
  await db.update(schema.leadMedia).set({ onQuote: on }).where(eq(schema.leadMedia.id, id));
  revalidatePath("/field", "layout");
  revalidatePath(`/b/${r.w.business.slug}`, "layout");
}

export async function deleteMedia(id: string) {
  const s = await requireSession();
  const r = await mediaFor(s, id);
  if (!r) return;
  await db.delete(schema.leadMedia).where(eq(schema.leadMedia.id, id));
  revalidatePath("/field", "layout");
  revalidatePath(`/b/${r.w.business.slug}`, "layout");
}

/** Show or hide an AI preview on the customer's quote. */
export async function setVisualOnQuote(id: string, on: boolean) {
  const s = await requireSession();
  const r = await visualFor(s, id);
  if (!r) return;
  await db.update(schema.workVisuals).set({ onQuote: on && Boolean(r.v.after) }).where(eq(schema.workVisuals.id, id));
  revalidatePath("/field", "layout");
  revalidatePath(`/b/${r.w.business.slug}`, "layout");
}

export async function deleteVisual(id: string) {
  const s = await requireSession();
  const r = await visualFor(s, id);
  if (!r) return;
  await db.delete(schema.workVisuals).where(eq(schema.workVisuals.id, id));
  revalidatePath("/field", "layout");
  revalidatePath(`/b/${r.w.business.slug}`, "layout");
}

/**
 * Call the customer from the main line: Twilio rings the worker's phone first, then connects the
 * customer, who sees the business number. The call is logged with the job's customer.
 */
export async function fieldCall(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user, contact: c } = await fieldWork(id);
  const to = toE164(c.phone);
  if (!to) return { error: "This customer has no valid phone number." };
  const mine = toE164(String(form.get("yourPhone") ?? ""));
  if (!mine) return { error: "Enter the phone you want to take the call on." };
  const from = phoneSettings(b).number;
  if (!from) return { error: "The business phone line isn't set up yet." };
  if (!twilioConfigured()) return { error: "The phone line isn't connected yet. Call from your own phone instead." };
  if (!(await allow(`field-call:${user.id}`, 20, 60))) return { error: "Too many calls in a row. Try again shortly." };
  const [row] = await db
    .insert(schema.calls)
    .values({ businessId: b.id, contactId: c.id, callSid: `pending-${crypto.randomUUID()}`, fromNumber: from, toNumber: to, status: "ringing", direction: "out", userId: user.id })
    .returning({ id: schema.calls.id });
  const base = appBase(await headers());
  try {
    const sid = await startTwilioCall(from, mine, `${base}/api/twilio/voice/bridge?c=${row.id}`, `${base}/api/twilio/voice/bridge-done?c=${row.id}`);
    if (sid) await db.update(schema.calls).set({ callSid: sid }).where(eq(schema.calls.id, row.id));
  } catch (e) {
    await db.delete(schema.calls).where(eq(schema.calls.id, row.id));
    return { error: e instanceof Error ? e.message : "Couldn't start the call." };
  }
  revalidatePath(`/field/${id}`);
  return { ok: "Calling your phone now. Answer it and you'll be connected to the customer from the main line." };
}

/**
 * Answer my bookings on this job for one day: "yes" (I'll be there) or "no" (can't make it, with a
 * reason). Every booking I'm on that day gets the answer; the job's team chat tells the managers.
 */
export async function respondToDay(workId: string, day: string, answer: "yes" | "no", _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user, job, lead, viewer } = await fieldWork(workId);
  if (viewer) return { error: "You're previewing as crew. Sign in as the crew member to answer." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !["yes", "no"].includes(answer)) return { error: "Something went wrong. Refresh the page." };
  const note = String(form.get("note") ?? "").trim().slice(0, 300);
  if (answer === "no" && !note) return { error: "Say why, so the office can find someone else." };
  const mine = await myStaffIds(user, [b]);
  const tz = businessTz(b);
  const where = [job ? eq(schema.scheduleEvents.jobId, job.id) : undefined, lead ? eq(schema.scheduleEvents.leadId, lead.id) : undefined].filter(Boolean);
  const events = mine.length && where.length
    ? await db.select({ id: schema.scheduleEvents.id, startsAt: schema.scheduleEvents.startsAt, endsAt: schema.scheduleEvents.endsAt, days: schema.scheduleEvents.days })
        .from(schema.scheduleEvents)
        .innerJoin(schema.eventStaff, eq(schema.eventStaff.eventId, schema.scheduleEvents.id))
        .where(and(or(...where), inArray(schema.eventStaff.staffId, mine)))
    : [];
  const ids = events.filter((e) => occurrences(e, tz).some((o) => o.day === day)).map((e) => e.id);
  if (!ids.length) return { error: "You're not booked on this job that day." };
  await db
    .update(schema.eventStaff)
    .set({ response: answer, respondedAt: new Date(), responseNote: note || null })
    .where(and(inArray(schema.eventStaff.eventId, ids), inArray(schema.eventStaff.staffId, mine)));
  const when = fmtYmd(day, { weekday: "short", month: "short", day: "numeric" });
  await postTeamNote(b.id, { jobId: job?.id ?? null, leadId: lead?.id ?? null }, answer === "yes" ? `👍 ${user.name} confirmed ${when}: they'll be there.` : `⚠️ ${user.name} can't make it on ${when}: ${note}`);
  revalidatePath(`/field/${workId}`);
  revalidatePath("/field");
  revalidatePath("/chat");
  if (job) revalidatePath(`/b/${b.slug}/jobs/${job.id}`);
  return { ok: answer === "yes" ? `Confirmed for ${when}.` : `Sent. The office knows you can't make it on ${when}.` };
}

/**
 * Record walking the job with the customer before quoting (from the lead page or the Field app):
 * what was covered and notes. The office can instead record that it was quoted without a walk, and why.
 */
export async function recordJobWalk(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user, lead } = await fieldWork(id);
  if (!lead) return { error: "This isn't a request, so there's no job walk to record." };
  const skip = String(form.get("skip") ?? "").trim().slice(0, 500);
  if (form.get("mode") === "skip") {
    if (isCrew(user)) return { error: "Only the office can quote without a walk." };
    if (skip.length < 3) return { error: "Say why it's quoted without a walk (e.g. the customer sent photos and measurements)." };
    const walk: JobWalk = { at: new Date().toISOString(), byId: user.id, byName: user.name, covered: [], skipped: skip };
    await db.update(schema.leads).set({ jobWalk: walk }).where(and(eq(schema.leads.id, lead.id), eq(schema.leads.businessId, b.id)));
    await postTeamNote(b.id, { jobId: null, leadId: lead.id }, `${user.name} is quoting without a job walk: ${skip}`);
  } else {
    const covered = form.getAll("covered").map(String).filter((k) => WALK_ITEMS.some(([x]) => x === k));
    if (!covered.length) return { error: "Tick what you covered on the walk." };
    const notes = String(form.get("notes") ?? "").trim().slice(0, 4000) || undefined;
    const date = String(form.get("date") ?? "");
    const at = /^\d{4}-\d{2}-\d{2}$/.test(date) && new Date(`${date}T12:00:00Z`) <= new Date(Date.now() + 864e5) ? new Date(`${date}T12:00:00Z`) : new Date();
    const walk: JobWalk = { at: at.toISOString(), byId: user.id, byName: user.name, covered, notes };
    await db.update(schema.leads).set({ jobWalk: walk, ...(lead.stage === "new" || lead.stage === "contacted" ? { stage: "site_visit" as const } : {}) }).where(and(eq(schema.leads.id, lead.id), eq(schema.leads.businessId, b.id)));
    const missing = WALK_ITEMS.filter(([k]) => !covered.includes(k)).map(([, l]) => l.toLowerCase());
    await postTeamNote(b.id, { jobId: null, leadId: lead.id }, `✅ ${user.name} walked the job with the customer. Covered: ${covered.map(walkItemLabel).join(", ")}.${missing.length ? ` Not covered: ${missing.join(", ")}.` : ""}${notes ? `\nNotes: ${notes}` : ""}${lead.scope?.ready ? "" : "\n📝 Next: fill in the job description and mark it ready. Quoting opens once it's defined."}`);
  }
  revalidatePath(`/field/${id}`);
  revalidatePath(`/b/${b.slug}`, "layout");
  return { ok: form.get("mode") === "skip" ? "Saved: quoted without a walk. Fill in the job description from what you know, then mark it ready to quote." : lead.scope?.ready ? "Job walk recorded." : "Job walk recorded. Next: fill in the job description below and mark it ready. Quoting opens once it's defined." };
}

/** Clear the job walk record (it was marked by mistake), to record it again. */
export async function clearJobWalkNow(id: string) {
  const { business: b, user, lead } = await fieldWork(id);
  if (!lead) return;
  if (isCrew(user) && lead.jobWalk?.byId !== user.id) throw new Error("Only the office or whoever recorded it can clear it.");
  await db.update(schema.leads).set({ jobWalk: null }).where(and(eq(schema.leads.id, lead.id), eq(schema.leads.businessId, b.id)));
  revalidatePath(`/field/${id}`);
  revalidatePath(`/b/${b.slug}`, "layout");
}

/**
 * Save the job description (scope by area, quantities, finishes) a worker builds before quoting, from the
 * request page or the Field app. Marking it ready tells the office in the team chat.
 */
export async function saveJobScope(id: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user, lead } = await fieldWork(id);
  if (!lead) return { error: "This isn't a request, so there's no job description to build." };
  const txt = (k: string, n: number) => String(form.get(k) ?? "").replace(/\r\n/g, "\n").trim().slice(0, n) || undefined;
  const t = walkthrough(b);
  const scope: JobScope = {
    summary: txt("summary", 1000),
    areas: parseAreas(String(form.get("areas") ?? ""), t.fields),
    finishes: txt("finishes", 2000),
    conditions: txt("conditions", 2000),
    exclusions: txt("exclusions", 1000),
    ready: form.get("ready") === "on",
    updatedAt: new Date().toISOString(),
    byId: user.id,
    byName: user.name,
  };
  if (standardReady(t, scope)) scope.standard = true;
  if (scope.ready && !taskCount(scope)) return { error: "Fill in at least one area (a measurement or a task) before marking it ready for the quote." };
  if (!scopeFilled(scope) && !scope.finishes && !scope.conditions) return { error: "Add what the customer wants: a summary or an area with tasks." };
  const wasReady = Boolean(lead.scope?.ready);
  await db.update(schema.leads).set({ scope }).where(and(eq(schema.leads.id, lead.id), eq(schema.leads.businessId, b.id)));
  if (scope.ready && !wasReady) {
    const n = taskCount(scope);
    await postTeamNote(b.id, { jobId: null, leadId: lead.id }, `📝 ${user.name} finished the job description: ${scope.areas.length} area${scope.areas.length === 1 ? "" : "s"}, ${n} item${n === 1 ? "" : "s"}. Ready to quote.`);
  }
  if (scope.ready) autoQuoteLater(b, lead.id);
  revalidatePath(`/field/${id}`);
  revalidatePath(`/b/${b.slug}`, "layout");
  return { ok: scope.ready ? "Saved and marked ready for the quote." : "Saved. Tick \u201cScope complete, ready to quote\u201d when it's complete." };
}

/**
 * A crew voice note (dictated on the phone, or typed): saved on the job as a note for the office, and
 * turned by the AI into a tidy job note plus a short, friendly update the crew can send the customer.
 * The draft is never sent here; the AI only rewords what was said (no prices, dates or promises added).
 */
export async function voiceNote(id: string, said: string): Promise<{ error?: string; note?: string; customer?: string; saved?: boolean }> {
  const { business: b, user, job, contact: c } = await fieldWork(id);
  if (!job) return { error: "Voice notes are for jobs." };
  const text = said.trim().slice(0, 4000);
  if (text.length < 3) return { error: "Say or type what happened first." };
  if (!(await allow(`voice:${user.id}`, 20, 60))) return { error: "That's a lot of notes this hour. Try again later." };
  const { aiWrite, parseJsonReply } = await import("@/lib/ai-write");
  const reply = parseJsonReply<{ note?: string; customer?: string }>(await aiWrite(
    "You tidy up a tradesperson's dictated job-site note. Return JSON only: {\"note\": string, \"customer\": string}. " +
      "\"note\": the note for the office, in short plain sentences or dashes: what was done, problems found, materials needed, what's next. Keep every fact, add none. " +
      "\"customer\": a short, friendly progress update to the homeowner (2-4 sentences, plain words, signed with the business name), only about things the note says; leave out internal details (costs, crew problems, blame). " +
      "Never invent prices, dates, times or promises that are not in the note. If the note has nothing a customer should hear, return an empty string for \"customer\".",
    `Business: ${b.name} (${b.trade}). Job: ${job.name}. Customer first name: ${c.firstName?.trim() || "there"}.\n\nDictated note:\n${text}`,
    { maxTokens: 600, temperature: 0.3 },
  ));
  const note = reply?.note?.trim() || text;
  await db.insert(schema.jobUpdates).values({ businessId: b.id, jobId: job.id, kind: "note", note: `🎙️ ${user.name ?? "Crew"}: ${note}`.slice(0, 4000), createdById: user.id });
  revalidatePath(`/field/${id}`);
  revalidatePath(`/b/${b.slug}/jobs/${job.id}`);
  return { saved: true, note, customer: reply ? reply.customer?.trim() ?? "" : undefined };
}
