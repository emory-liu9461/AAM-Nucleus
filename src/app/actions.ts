"use server";

import { nextInvoiceNumber, withTax } from "@/lib/invoice-new";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { dollarsToCents, slugify, channelsText } from "@/lib/format";
import { can, requireBusiness, requirePermission } from "@/lib/session";
import { BRAND_LOGOS, SITE_THEMES, guaranteeDays, guaranteeLabel, guaranteeWithin, normalizeDomain, normalizeSitePath, pageSections, presetWarranty, previewLink, toLines } from "@/lib/site-defaults";
import type { AlertSettings, AssistantSettings, EmailSettings, PhoneSettings, ReviewSettings, SiteContent, SiteSectionKey, SiteSectionText } from "@/db/schema";
import { alertSettings, notify } from "@/lib/alerts";
import { sendReviewRequest } from "@/lib/reviews";
import { phoneSettings, sendBusinessSms, smsConversation } from "@/lib/sms";
import { emailConversation, sendBusinessEmail } from "@/lib/email";
import { appBase, startTwilioCall, toE164, twilioConfigured } from "@/lib/twilio";
import { headers } from "next/headers";
import { normalizeSiteUrl, websiteBaseUrl } from "@/lib/app-settings";
import { SOCIAL_CHANNELS, normalizeSocialUrl } from "@/lib/social";
import { removeAccount, syncBusinessSocial, upsertAccount, youtubeConfigured } from "@/lib/social-sync";
import { findYouTubeChannel } from "@/lib/social-sync/youtube";
import { saveStats } from "@/lib/social-sync/store";
import { DEFAULT_BOOKING, isValidTimezone } from "@/lib/availability";
import { cancelCrewInvites } from "@/lib/staff";
import { syncJobDates } from "@/lib/jobs";
import { sendStarted, sendVisitCancelled } from "@/lib/workflow";
import { afterCompleted } from "@/lib/job-review";
import { postTeamNote } from "@/lib/team-chat";
import { sendInvoiceLink } from "@/app/payment-actions";
import { winLead } from "@/lib/quotes";
import { sendMetaReply } from "@/lib/meta-inbox";
import { isGenericTitle, isPlaceholderTitle, realName, refreshJobNames } from "@/lib/names";
import { copyIdentity, matchAllPast, mergeContacts } from "@/lib/contact-match";
import { redatePlan } from "@/lib/checklist";
import { isDone, setJobPaid, syncInvoiceJob, syncJobPaid } from "@/lib/job-paid";

// Every action checks the signed-in user's access first. requireBusiness() 404s
// if the user isn't assigned to that business; the optional permission argument
// enforces the role rules in src/lib/session.ts.

const { businesses, contacts, leads, jobs, invoices, payments, scheduleEvents, chatConversations, inboxMessages, appSettings, socialAccounts } = schema;

// Form text, trimmed and capped (nothing in Nucleus needs more than 20,000 characters in one field).
const str = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" && v.trim() ? v.trim().slice(0, 20000) : null;
};
const req = (f: FormData, k: string) => {
  const v = str(f, k);
  if (!v) throw new Error(`${k} is required`);
  return v;
};

/* ---------- businesses (owner only) ---------- */

const bizSchema = z.object({
  name: z.string().min(2),
  trade: z.string().min(2),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  website: z.string().nullable(),
});

const bizFromForm = (form: FormData, fallbackColor = "#2563eb") =>
  bizSchema.parse({
    name: str(form, "name"),
    trade: str(form, "trade"),
    color: str(form, "color") ?? fallbackColor,
    phone: str(form, "phone"),
    email: str(form, "email"),
    website: str(form, "website"),
  });

export async function createBusiness(form: FormData) {
  await requirePermission("manage_business");
  const data = bizFromForm(form);
  let slug = slugify(str(form, "slug") ?? data.name) || "business";
  const taken = await db.select({ slug: businesses.slug }).from(businesses).where(sql`${businesses.slug} like ${slug + "%"}`);
  if (taken.some((t) => t.slug === slug)) slug = `${slug}-${taken.length + 1}`;
  await db.insert(businesses).values({ ...data, slug });
  revalidatePath("/", "layout");
  redirect(`/b/${slug}`);
}

export async function updateBusiness(slug: string, _: { error?: string; ok?: string } | null, form: FormData) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const parsed = bizSchema.safeParse({
    name: str(form, "name"), trade: str(form, "trade"), color: str(form, "color") ?? b.color,
    phone: str(form, "phone"), email: str(form, "email"), website: str(form, "website"),
  });
  if (!parsed.success) return { error: "Check the name, trade and color." };
  await db.update(businesses).set(parsed.data).where(eq(businesses.id, b.id));
  revalidatePath("/", "layout");
  return { ok: "Saved. Your website shows the new name, phone, email and color within about a minute." };
}

export async function setBusinessArchived(slug: string, archived: boolean) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  await db.update(businesses).set({ archived }).where(eq(businesses.id, b.id));
  revalidatePath("/", "layout");
  if (archived) redirect("/");
}

/* ---------- CRM (all roles) ---------- */

export async function createLead(slug: string, form: FormData) {
  const { business: b, user } = await requireBusiness(slug);
  const source = (str(form, "source") ?? "other") as (typeof schema.leadSource.enumValues)[number];
  const [c] = await db
    .insert(contacts)
    .values({
      businessId: b.id,
      firstName: req(form, "firstName"),
      lastName: str(form, "lastName") ?? "",
      email: str(form, "email"),
      phone: str(form, "phone"),
      address: str(form, "address"),
      city: str(form, "city"),
      source,
    })
    .returning();
  await db.insert(leads).values({
    businessId: b.id,
    contactId: c.id,
    title: req(form, "title"),
    source,
    estimatedValue: dollarsToCents(form.get("estimatedValue")),
    notes: str(form, "notes"),
    createdById: user.id,
  });
  revalidatePath(`/b/${slug}`, "layout");
}

export async function setLeadStage(slug: string, leadId: string, form: FormData) {
  const { business: b, user } = await requireBusiness(slug);
  const stage = req(form, "stage") as (typeof schema.leadStage.enumValues)[number];
  // Winning a lead creates its job automatically (once), with the customer-workflow welcome.
  const [before] = await db.select({ stage: leads.stage }).from(leads).where(and(eq(leads.id, leadId), eq(leads.businessId, b.id)));
  if (!before) return;
  const closed = (s: string) => s === "won" || s === "lost";
  if (stage === "won") await winLead(b, leadId, { userId: user.id });
  else await db.update(leads).set({
    stage,
    closedAt: stage === "lost" ? new Date() : null,
    // Brought back from Lost/Won: flag it (Leads badge, "Reopened" tag) until someone moves it on.
    reopenedAt: closed(before.stage) && !closed(stage) ? new Date() : null,
  }).where(and(eq(leads.id, leadId), eq(leads.businessId, b.id)));
  revalidatePath(`/b/${slug}`, "layout");
  revalidatePath("/");
}

/* ---------- contact profile ---------- */

export async function saveContact(slug: string, contactId: string, _: { error?: string; ok?: string } | null, form: FormData) {
  const { business: b } = await requireBusiness(slug);
  const firstName = str(form, "firstName");
  if (!firstName) return { error: "Enter a first name." };
  const email = str(form, "email")?.toLowerCase() ?? null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "That email address doesn't look right." };
  const [row] = await db
    .update(contacts)
    .set({
      firstName: firstName.slice(0, 100),
      lastName: (str(form, "lastName") ?? "").slice(0, 100),
      phone: str(form, "phone")?.slice(0, 40) ?? null,
      email,
      address: str(form, "address")?.slice(0, 200) ?? null,
      city: str(form, "city")?.slice(0, 100) ?? null,
      zip: str(form, "zip")?.slice(0, 20) ?? null,
      notes: str(form, "notes")?.slice(0, 5000) ?? null,
    })
    .where(and(eq(contacts.id, contactId), eq(contacts.businessId, b.id)))
    .returning({ id: contacts.id });
  if (!row) return { error: "Not found." };
  await refreshJobNames(row.id);
  revalidatePath(`/b/${slug}`, "layout");
  return { ok: "Saved." };
}

/** A lead id from a form, only if it belongs to this business. */
async function ownLead(businessId: string, leadId: string | null | undefined) {
  if (!leadId || !/^[0-9a-f-]{36}$/.test(leadId)) return null;
  const [l] = await db.select({ id: leads.id }).from(leads).where(and(eq(leads.id, leadId), eq(leads.businessId, businessId)));
  return l?.id ?? null;
}

/** Text or email a lead/customer from the business (its Twilio number or business email), logged in their conversation. */
export async function messageContact(slug: string, contactId: string, leadId: string | null, channel: "sms" | "email", _: { error?: string; ok?: string } | null, form: FormData) {
  const { business: b, user } = await requireBusiness(slug);
  const [c] = await db.select().from(contacts).where(and(eq(contacts.id, contactId), eq(contacts.businessId, b.id)));
  if (!c) return { error: "Contact not found." };
  const body = (str(form, "body") ?? "").slice(0, channel === "sms" ? 1500 : 20000);
  if (!body) return { error: "Type a message first." };
  if (channel === "sms") {
    const phone = toE164(c.phone);
    if (!phone) return { error: "This contact has no valid phone number." };
    const conv = await smsConversation(b, phone, c, leadId);
    const r = await sendBusinessSms(b, phone, body, { conversationId: conv.id, contactId: c.id, author: "staff", sentById: user.id, leadId: await ownLead(b.id, leadId) });
    await db.update(chatConversations).set({ aiPaused: true }).where(eq(chatConversations.id, conv.id)); // you've taken over
    revalidatePath(`/b/${slug}`, "layout");
    return "error" in r && r.error ? { error: `${r.error} You can still text them from your phone.` } : { ok: "Text sent from the business number." };
  }
  if (!c.email) return { error: "This contact has no email address." };
  const subject = (str(form, "subject") ?? `Your request with ${b.name}`).slice(0, 200);
  const conv = await emailConversation(b, c.email.toLowerCase(), c, leadId);
  const r = await sendBusinessEmail(b, c.email, subject, body, { conversationId: conv.id, contactId: c.id, author: "staff", sentById: user.id, leadId: await ownLead(b.id, leadId) });
  await db.update(chatConversations).set({ aiPaused: true }).where(eq(chatConversations.id, conv.id));
  revalidatePath(`/b/${slug}`, "layout");
  return "error" in r && r.error ? { error: `${r.error} You can still email them from your own email app.` } : { ok: "Email sent from the business address." };
}

/**
 * Call from Nucleus: Twilio rings your phone first; when you answer, it calls the customer from
 * the business number. The call is logged, so the conversation counts as replied.
 */
export async function callContact(slug: string, contactId: string, _: { error?: string; ok?: string } | null, form: FormData) {
  const { business: b, user } = await requireBusiness(slug);
  const [c] = await db.select().from(contacts).where(and(eq(contacts.id, contactId), eq(contacts.businessId, b.id)));
  if (!c) return { error: "Contact not found." };
  const to = toE164(c.phone);
  if (!to) return { error: "This contact has no valid phone number." };
  const mine = toE164(str(form, "yourPhone"));
  if (!mine) return { error: "Enter the phone you want to take the call on." };
  const from = phoneSettings(b).number;
  if (!from) return { error: "Set up the business's Twilio number first (Inbox → Settings)." };
  if (!twilioConfigured()) return { error: "Twilio isn't connected yet. Call from your own phone instead." };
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
  revalidatePath(`/b/${slug}`, "layout");
  return { ok: `Calling your phone now. Answer it and you'll be connected to ${c.firstName || "the customer"} from the business number.` };
}

/* ---------- jobs ---------- */

export async function updateJob(slug: string, jobId: string, form: FormData) {
  const { business: b, user } = await requireBusiness(slug);
  const asked = req(form, "status") as (typeof schema.jobStatus.enumValues)[number];
  const [prev] = await db.select({ status: jobs.status, approved: jobs.checklistApprovedAt }).from(jobs).where(and(eq(jobs.id, jobId), eq(jobs.businessId, b.id)));
  // Only an owner confirms a job is done (the second of the two checks); others keep the job's status.
  // Closed follows from Completed + Fully paid, so picking Closed means Completed (it closes once it's paid).
  const wanted = asked === "closed" ? "completed" : asked;
  const wasDone = prev ? isDone(prev.status) : false;
  // Only an owner confirms a job is done (the second of the two checks); others keep the job's status.
  const picked = wanted === "completed" && !wasDone && user.role !== "owner" ? prev?.status ?? "in_progress" : wanted === "completed" && prev?.status === "closed" ? "closed" : wanted;
  // A job only starts once its task list has been checked and approved.
  const status = picked === "in_progress" && prev && prev.status !== "in_progress" && !prev.approved ? prev.status : picked;
  const confirmed =
    isDone(status) && !wasDone ? { confirmedAt: new Date(), confirmedById: user.id } :
    !isDone(status) && wasDone ? { confirmedAt: null, confirmedById: null, confirmNote: null, reviewedAt: null, reviewedById: null, reviewNote: null, closedAt: null } : {};
  const [was] = await db.select({ endDate: jobs.endDate }).from(jobs).where(and(eq(jobs.id, jobId), eq(jobs.businessId, b.id)));
  // The job page's details form has no dates (they're set in the plan): leave them, except a job
  // finished with no end date ends today.
  const withDates = form.has("startDate") || form.has("endDate");
  const dates = withDates
    ? { status, startDate: str(form, "startDate"), endDate: str(form, "endDate") ?? (isDone(status) ? new Date().toISOString().slice(0, 10) : null) }
    : { status, ...(isDone(status) && !was?.endDate ? { endDate: new Date().toISOString().slice(0, 10) } : {}) };
  // Staff can move a job along but never see or change money fields.
  const money = can(user, "view_financials") && form.has("estimatedCost")
    ? {
        // The contract changes only through a new quote the customer accepts (reviseJobPrice).
        estimatedCost: dollarsToCents(form.get("estimatedCost")),
        actualCost: dollarsToCents(form.get("actualCost")),
      }
    : {};
  const [before] = await db.select({ status: jobs.status, startDate: jobs.startDate, endDate: jobs.endDate, datesSet: jobs.datesSet }).from(jobs).where(and(eq(jobs.id, jobId), eq(jobs.businessId, b.id)));
  // Dates changed by hand become the job's window (bookings won't shrink them).
  const datesSet = withDates && before && (before.startDate !== dates.startDate || before.endDate !== dates.endDate) ? Boolean(dates.startDate && dates.endDate) : undefined;
  await db
    .update(jobs)
    .set({ ...dates, ...money, ...confirmed, ...(datesSet !== undefined ? { datesSet } : {}) })
    .where(and(eq(jobs.id, jobId), eq(jobs.businessId, b.id)));
  if (withDates) await redatePlan(jobId);
  // Just finished: the customer workflow's "completed" message (with the review link), or,
  // if that's turned off, the plain review request (Social → Marketing).
  if (isDone(status) && !wasDone) await afterCompleted(b, jobId, user.id);
  // Fully paid: ticked by hand (money taken outside Nucleus) or worked out from the invoices; Completed + paid = Closed.
  if (can(user, "manage_invoices") && form.has("paidShown")) {
    const [j] = await db.select({ paidManually: jobs.paidManually, paidAt: jobs.paidAt }).from(jobs).where(eq(jobs.id, jobId));
    const ticked = form.get("paid") === "on";
    if (j && ticked !== Boolean(j.paidAt)) await setJobPaid(jobId, ticked, user.id);
  }
  await syncJobPaid(jobId);
  // Work started: the customer gets the link to follow the job's progress (once).
  if (status === "in_progress" && before?.status !== "in_progress") await sendStarted(b, jobId, { userId: user.id }).catch((e) => console.error("started message:", e));
  revalidatePath(`/b/${slug}`, "layout");
  revalidatePath("/");
}

/* ---------- invoices & payments (owner + manager) ---------- */

export async function createInvoice(slug: string, form: FormData) {
  const { business: b, user } = await requireBusiness(slug, "manage_invoices");
  const jobId = req(form, "jobId");
  const [job] = await db.select().from(jobs).where(and(eq(jobs.id, jobId), eq(jobs.businessId, b.id)));
  if (!job) throw new Error("Job not found");
  const issued = new Date();
  const due = new Date(issued.getTime() + Number(str(form, "terms") ?? 15) * 864e5);
  // Approved change orders ticked on the form (only this job's, and only ones not invoiced yet) are added on top.
  const picked = form.getAll("changeOrderIds").map(String).filter((v) => /^[0-9a-f-]{36}$/.test(v));
  const cos = picked.length
    ? await db.select().from(schema.changeOrders).where(and(eq(schema.changeOrders.jobId, job.id), eq(schema.changeOrders.status, "accepted"), sql`${schema.changeOrders.invoiceId} is null`, inArray(schema.changeOrders.id, picked)))
    : [];
  const base = dollarsToCents(form.get("amount"));
  const subtotal = base + cos.reduce((sum, c) => sum + c.subtotal, 0);
  if (subtotal <= 0) throw new Error("Enter an amount or tick approved change orders for this job.");
  const desc = [str(form, "description"), cos.length ? `Includes change order${cos.length === 1 ? "" : "s"} ${cos.map((c) => c.number).join(", ")}` : null].filter(Boolean).join(" · ") || null;
  const [inv] = await db.insert(invoices).values({
    businessId: b.id,
    contactId: job.contactId,
    jobId: job.id,
    number: await nextInvoiceNumber(b),
    description: desc,
    // The amount typed in is before tax; the business's tax rate (Settings → Sales tax) is added on top.
    ...withTax(subtotal, b),
    status: "sent",
    issuedAt: issued.toISOString().slice(0, 10),
    dueAt: due.toISOString().slice(0, 10),
    createdById: user.id,
  }).returning({ id: invoices.id, number: invoices.number });
  if (cos.length) await db.update(schema.changeOrders).set({ invoiceId: inv.id }).where(inArray(schema.changeOrders.id, cos.map((c) => c.id)));
  await syncJobPaid(job.id); // a new bill: the job isn't fully paid until it's paid
  // "Create and send to customer": text and email them its link to pay; the job's team chat says how it went.
  if (form.get("send") === "1") {
    const r = await sendInvoiceLink(slug, inv.id, null, new FormData());
    await postTeamNote(b.id, { jobId: job.id, leadId: job.leadId }, r?.ok ? `🧾 Invoice ${inv.number} ${r.ok.replace(/^Sent/, "sent to the customer")}` : `🧾 Invoice ${inv.number} made but not sent: ${r?.error ?? "unknown error"}`);
  }
  revalidatePath(`/b/${slug}`, "layout");
  revalidatePath("/");
}

export async function voidInvoice(slug: string, invoiceId: string) {
  const { business: b } = await requireBusiness(slug, "manage_invoices");
  const [gone] = await db.update(invoices).set({ status: "void" }).where(and(eq(invoices.id, invoiceId), eq(invoices.businessId, b.id))).returning({ id: invoices.id });
  // Its change orders can go on another invoice.
  if (gone) await db.update(schema.changeOrders).set({ invoiceId: null }).where(eq(schema.changeOrders.invoiceId, gone.id));
  if (gone) await syncInvoiceJob(gone.id);
  revalidatePath(`/b/${slug}`, "layout");
  revalidatePath("/");
}

/* ---------- schedule (all roles); creating and editing work is in staff-actions.ts ---------- */

export async function deleteEvent(slug: string, eventId: string) {
  const { business: b } = await requireBusiness(slug);
  await sendVisitCancelled(b, eventId).catch((e) => console.error("visit cancelled message:", e)); // the customer, if it was still to come
  await cancelCrewInvites(b, eventId); // anyone on it gets a cancellation
  const [gone] = await db.delete(scheduleEvents).where(and(eq(scheduleEvents.id, eventId), eq(scheduleEvents.businessId, b.id))).returning({ jobId: scheduleEvents.jobId });
  await syncJobDates(b, gone?.jobId); // the job's dates follow what's left on its schedule
  revalidatePath(`/b/${slug}`, "layout");
  revalidatePath("/");
}


/* ---------- website lead capture (owner) ---------- */

export async function updateWebsiteSettings(slug: string, form: FormData) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  await db
    .update(businesses)
    .set({
      formEnabled: form.get("formEnabled") === "on",
      formHeading: str(form, "formHeading"),
      formServices: str(form, "formServices"),
      formThankYou: str(form, "formThankYou"),
      allowedDomains: str(form, "allowedDomains"),
    })
    .where(eq(businesses.id, b.id));
  revalidatePath(`/b/${slug}/social`);
}

export async function regenerateFormKey(slug: string) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  await db
    .update(businesses)
    .set({ formKey: sql`replace(gen_random_uuid()::text, '-', '')` })
    .where(eq(businesses.id, b.id));
  revalidatePath(`/b/${slug}/social`);
}

/* ---------- public website content (owner) ---------- */

export async function updateSiteContent(slug: string, _: { error?: string; ok?: string } | null, form: FormData) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const lines = (k: string) => (str(form, k) ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  const rawDomain = str(form, "domain");
  const domain = normalizeDomain(rawDomain);
  if (rawDomain && !domain) return { error: "Domain should look like yourcompany.com" };
  if (domain) {
    const [taken] = await db.select({ id: businesses.id }).from(businesses).where(and(eq(businesses.domain, domain), sql`${businesses.id} <> ${b.id}`));
    if (taken) return { error: `${domain} is already used by another business` };
  }
  const rawPath = str(form, "sitePath");
  const sitePath = normalizeSitePath(rawPath);
  if (rawPath && !sitePath) return { error: "Website path should be letters, numbers and dashes, like arcuscleaning (and not a page name such as quote or about)" };
  if (sitePath) {
    const [taken] = await db
      .select({ id: businesses.id })
      .from(businesses)
      .where(and(sql`${businesses.id} <> ${b.id}`, or(eq(businesses.sitePath, sitePath), and(eq(businesses.slug, sitePath), isNull(businesses.sitePath)))));
    if (taken) return { error: `/${sitePath} is already used by another business` };
  }
  const years = Number(str(form, "yearsInBusiness"));
  const logoKey = str(form, "logo") ?? undefined;
  const logo = logoKey === "none" || BRAND_LOGOS.some((l) => l.key === logoKey) ? logoKey : undefined;
  const site: SiteContent = {
    logo,
    tagline: str(form, "tagline") ?? undefined,
    heroHeadline: str(form, "heroHeadline") ?? undefined,
    heroSubheadline: str(form, "heroSubheadline") ?? undefined,
    about: str(form, "about") ?? undefined,
    yearsInBusiness: Number.isFinite(years) && years > 0 ? Math.round(years) : undefined,
    license: str(form, "license") ?? undefined,
    insured: form.get("insured") === "on",
    warranty: str(form, "warranty") ?? undefined,
    hours: str(form, "hours") ?? undefined,
    primaryCity: str(form, "primaryCity") ?? undefined,
    serviceAreas: lines("serviceAreas"),
    services: lines("services").map((l) => {
      const [name, ...rest] = l.split("|");
      return { name: name.trim(), summary: rest.join("|").trim() || undefined };
    }).filter((s) => s.name),
    reviews: [
      ...lines("reviews").map((l) => {
        const [name, city, text, rating] = l.split("|").map((p) => p.trim());
        return { name, city: city || undefined, text: text ?? "", rating: Number(rating) || 5 };
      }).filter((r) => r.name && r.text),
      // Reviews imported from Google / Facebook aren't in the text box; keep them.
      ...(b.site?.reviews ?? []).filter((r) => r.ext),
    ],
    reviewImport: b.site?.reviewImport,
    financing: str(form, "financing") ?? undefined,
    theme: SITE_THEMES.some((t) => t.key === str(form, "theme")) ? (str(form, "theme") as SiteContent["theme"]) : undefined,
    guaranteeDays: (() => {
      const n = Number(str(form, "guaranteeDays") ?? "14");
      return Number.isFinite(n) && n >= 0 && n <= 365 && Math.round(n) !== 14 ? Math.round(n) : undefined;
    })(),
    ...editableSections(b, form),
    social: b.site?.social ?? {}, // edited on the Social tab
    seo: b.site?.seo, // edited on Social → Stats & optimize
    analytics: { ga4: str(form, "ga4") ?? undefined, googleAds: str(form, "googleAds") ?? undefined, metaPixel: str(form, "metaPixel") ?? undefined },
    legal: {
      legalName: str(form, "legalName")?.slice(0, 200) ?? undefined,
      address: str(form, "legalAddress")?.slice(0, 300) ?? undefined,
      privacyOfficer: str(form, "privacyOfficer")?.slice(0, 120) ?? undefined,
      privacyEmail: str(form, "privacyEmail")?.toLowerCase().slice(0, 200) ?? undefined,
      taxNumber: str(form, "taxNumber")?.slice(0, 40) ?? undefined,
    },
  };
  // A newly chosen trade logo brings its brand color with it.
  const picked = logo && logo !== b.site?.logo ? BRAND_LOGOS.find((l) => l.key === logo && l.key !== "arcus") : undefined;
  await db.update(businesses).set({ domain, sitePath, site, ...(picked ? { color: picked.accent } : {}) }).where(eq(businesses.id, b.id));
  revalidatePath("/", "layout");
  return { ok: `Saved.${picked ? ` Brand color set to match ${picked.name}.` : ""} The live website updates within about a minute.` };
}

/**
 * Trust points, "What we stand for", "How it works" and section headings. Anything left the
 * same as what the editor showed for the defaults is saved as "automatic", so it keeps
 * following the defaults (e.g. a changed warranty or licence number flows into the trust points).
 */
function editableSections(b: Pick<typeof businesses.$inferSelect, "name" | "trade" | "site">, form: FormData): Pick<SiteContent, "trustPoints" | "priorities" | "process" | "sections"> {
  const old = b.site ?? {};
  const shown = pageSections(b, { ...old, trustPoints: undefined, priorities: undefined, process: undefined, sections: undefined }, old.warranty || null);
  const norm = (v: string) => v.split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
  const pairs = (k: string, dflt: { a: string; b?: string }[]) => {
    const raw = norm(String(form.get(k) ?? ""));
    if (!raw || raw === norm(toLines(dflt))) return undefined;
    return raw.split("\n").slice(0, 12).map((l) => {
      const [a, ...rest] = l.split("|");
      return { a: a.trim().slice(0, 80), b: rest.join("|").trim().slice(0, 300) || undefined };
    }).filter((x) => x.a);
  };
  // A customized list keeps up with a changed warranty (the line that showed the old one).
  const oldWarranty = old.warranty || "";
  const newWarranty = String(form.get("warranty") ?? "").trim();
  // …and with a changed guarantee (0 days removes that line).
  const oldDays = guaranteeDays(b);
  const n = Number(String(form.get("guaranteeDays") ?? "14").trim() || "14");
  const newDays = Number.isFinite(n) && n >= 0 && n <= 365 ? Math.round(n) : oldDays;
  const isOldGuarantee = (x: { a: string }) => oldDays > 0 && x.a === guaranteeLabel(oldDays);
  const trust = pairs("trustPoints", shown.trustPoints.map((t) => ({ a: t.label, b: t.detail })))
    ?.flatMap((x) => (oldWarranty && x.b === oldWarranty ? (newWarranty ? [{ ...x, b: newWarranty }] : []) : [x]))
    .flatMap((x) =>
      !isOldGuarantee(x) || newDays === oldDays ? [x]
      : newDays === 0 ? []
      : [{ a: guaranteeLabel(newDays), b: `Not satisfied? Tell us within ${guaranteeWithin(newDays)} and we'll make it right` }],
    );
  // Guarantee switched back on: put its line back (second, as in the defaults).
  if (trust && oldDays === 0 && newDays > 0 && !trust.some((x) => /guarantee/i.test(x.a)))
    trust.splice(1, 0, { a: guaranteeLabel(newDays), b: `Not satisfied? Tell us within ${guaranteeWithin(newDays)} and we'll make it right` });
  const pri = pairs("priorities", shown.priorities.map((t) => ({ a: t.title, b: t.text })));
  const proc = pairs("process", shown.process.map((t) => ({ a: t.title, b: t.text })));
  const sections: Partial<Record<SiteSectionKey, SiteSectionText>> = {};
  for (const [k, d] of Object.entries(shown.sections) as [SiteSectionKey, Required<SiteSectionText>][]) {
    const o: SiteSectionText = {};
    if (form.get(`sec_${k}_show`) !== "on") o.show = false;
    for (const f of ["eyebrow", "title", "intro"] as const) {
      if (!form.has(`sec_${k}_${f}`)) continue;
      const v = String(form.get(`sec_${k}_${f}`) ?? "").trim().slice(0, f === "intro" ? 400 : 120);
      if (v !== d[f]) o[f] = v;
    }
    if (Object.keys(o).length) sections[k] = o;
  }
  return {
    trustPoints: trust?.map((x) => ({ label: x.a, detail: x.b })),
    priorities: pri?.map((x) => ({ title: x.a, text: x.b })),
    process: proc?.map((x) => ({ title: x.a, text: x.b })),
    sections: Object.keys(sections).length ? sections : undefined,
  };
}

/* ---------- AI website assistant (owner) ---------- */

export async function updateAssistantSettings(slug: string, _: { error?: string; ok?: string } | null, form: FormData) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const time = (k: string, d: string) => (/^\d{2}:\d{2}$/.test(str(form, k) ?? "") ? (str(form, k) as string) : d);
  const num = (k: string, d: number, min: number, max: number) => {
    const n = Number(str(form, k));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : d;
  };
  const start = time("start", "09:00");
  const end = time("end", "17:00");
  if (end <= start) return { error: "End time must be after start time" };
  const days = form.getAll("days").map(Number).filter((d) => d >= 0 && d <= 6);
  if (!days.length) return { error: "Pick at least one day for appointments" };
  const timezone = str(form, "timezone") ?? DEFAULT_BOOKING.timezone;
  if (!isValidTimezone(timezone)) return { error: "Unknown time zone" };
  const assistant: AssistantSettings = {
    enabled: form.get("enabled") === "on",
    timezone,
    days,
    start,
    end,
    slotMinutes: num("slotMinutes", 30, 15, 240),
    bufferMinutes: num("bufferMinutes", 0, 0, 120),
    minNoticeHours: num("minNoticeHours", 12, 0, 168),
    afterHoursGapHours: num("afterHoursGapHours", 2, 0, 12),
    daysAhead: num("daysAhead", 14, 1, 60),
    offerCalls: form.get("offerCalls") === "on",
    teamPicksWalkTimes: form.get("teamPicksWalkTimes") === "on",
    walkTimes: b.assistant?.walkTimes,
    instructions: (str(form, "instructions") ?? "").slice(0, 4000) || undefined,
  };
  await db.update(businesses).set({ assistant }).where(eq(businesses.id, b.id));
  revalidatePath(`/b/${slug}/social`, "layout");
  return { ok: assistant.enabled ? "Saved. The assistant is on." : "Saved. The assistant is off." };
}

/* ---------- Inbox: texts + email (all roles), phone/email settings (owner) ---------- */

async function inboxConversation(slug: string, conversationId: string) {
  const ctx = await requireBusiness(slug);
  const [conv] = await db
    .select()
    .from(chatConversations)
    .where(and(eq(chatConversations.id, conversationId), eq(chatConversations.businessId, ctx.business.id)));
  if (!conv || conv.channel === "web" || !conv.address) throw new Error("Conversation not found");
  return { ...ctx, conv };
}

export async function sendInboxReply(slug: string, conversationId: string, _: { error?: string; ok?: string } | null, form: FormData) {
  const { business: b, user, conv } = await inboxConversation(slug, conversationId);
  const body = (str(form, "body") ?? "").slice(0, conv.channel === "email" ? 20000 : 1500);
  if (!body) return { error: "Type a message first" };
  let result;
  // Replying from a job (lead page or a job in Messages) files the message under that job.
  const leadId = await ownLead(b.id, str(form, "leadId"));
  if (conv.channel === "messenger" || conv.channel === "instagram") {
    result = await sendMetaReply(b, conv, body, { author: "staff", sentById: user.id, leadId });
  } else if (conv.channel === "sms" || conv.channel === "whatsapp") {
    result = await sendBusinessSms(b, conv.address!, body, { conversationId: conv.id, contactId: conv.contactId, author: "staff", sentById: user.id, channel: conv.channel, leadId });
  } else {
    const [lastIn] = await db
      .select()
      .from(inboxMessages)
      // Thread onto the customer's latest real email (auto-replies carry no Message-ID we can use).
      .where(and(eq(inboxMessages.conversationId, conv.id), eq(inboxMessages.direction, "in"), sql`${inboxMessages.externalId} is not null`, sql`${inboxMessages.subject} !~* '^(out of office|automatic reply|auto(matic)?[- ]?reply)'`))
      .orderBy(desc(inboxMessages.createdAt))
      .limit(1);
    const subject = lastIn?.subject ? (/^re:/i.test(lastIn.subject) ? lastIn.subject : `Re: ${lastIn.subject}`) : `Message from ${b.name}`;
    result = await sendBusinessEmail(b, conv.address!, subject, body, { conversationId: conv.id, contactId: conv.contactId, author: "staff", sentById: user.id, inReplyTo: lastIn?.externalId, leadId });
  }
  // A person has taken over: the AI stops replying in this conversation.
  await db.update(chatConversations).set({ aiPaused: true }).where(eq(chatConversations.id, conv.id));
  revalidatePath(`/b/${slug}/inbox`, "layout");
  revalidatePath(`/b/${slug}/inbox/settings`);
  return "error" in result && result.error ? { error: result.error } : { ok: "Sent. The AI is paused for this conversation." };
}

export async function setConversationAi(slug: string, conversationId: string, paused: boolean) {
  const { conv } = await inboxConversation(slug, conversationId);
  await db.update(chatConversations).set({ aiPaused: paused }).where(eq(chatConversations.id, conv.id));
  revalidatePath(`/b/${slug}/inbox`, "layout");
  revalidatePath(`/b/${slug}/inbox/settings`);
}

export async function updatePhoneSettings(slug: string, _: { error?: string; ok?: string } | null, form: FormData) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const rawNumber = str(form, "number");
  const number = rawNumber ? toE164(rawNumber) : null;
  if (rawNumber && !number) return { error: "Twilio number should look like +15551234567 or (555) 123-4567" };
  const forwardLines = (str(form, "forwardTo") ?? "").split(/[\n,]+/).map((l) => l.trim()).filter(Boolean);
  const forwardTo = forwardLines.map(toE164);
  if (forwardTo.some((n) => !n)) return { error: "Each forwarding number should be a full phone number" };
  if (number) {
    const others = await db.select({ id: businesses.id, name: businesses.name }).from(businesses).where(sql`${businesses.phoneSettings}->>'number' = ${number} and ${businesses.id} <> ${b.id}`);
    if (others.length) return { error: `${number} is already used by ${others[0].name}` };
    if (forwardTo.includes(number)) return { error: "Don't forward the Twilio number to itself" };
  }
  const ring = Number(str(form, "ringSeconds"));
  const phoneSettings: PhoneSettings = {
    number: number ?? undefined,
    forwardTo: forwardTo as string[],
    ringSeconds: Number.isFinite(ring) ? Math.min(60, Math.max(10, Math.round(ring))) : 20,
    whisper: form.get("whisper") === "on",
    voicemail: form.get("voicemail") === "on",
    transcribeVoicemail: form.get("transcribeVoicemail") === "on",
    missedCallTextBack: form.get("missedCallTextBack") === "on",
    missedCallMessage: (str(form, "missedCallMessage") ?? "").slice(0, 320) || undefined,
    smsAssistant: form.get("smsAssistant") === "on",
    crewReplyTexts: form.get("crewReplyTexts") === "on" || undefined,
    whatsapp: form.get("whatsapp") === "on" || undefined,
    whatsappNumber: undefined,
    blocked: b.phoneSettings?.blocked, // set under Spam protection
    trackingNumbers: b.phoneSettings?.trackingNumbers, // set under Tracking numbers
    aiPerDay: b.phoneSettings?.aiPerDay,
  };
  const rawWa = str(form, "whatsappNumber");
  if (rawWa) {
    const wa = toE164(rawWa);
    if (!wa) return { error: "The WhatsApp number should look like +15551234567" };
    if (wa !== number) phoneSettings.whatsappNumber = wa;
  }
  if (phoneSettings.whatsapp && !number && !phoneSettings.whatsappNumber) return { error: "Add the Twilio number (or a WhatsApp number) before turning on WhatsApp" };
  await db.update(businesses).set({ phoneSettings }).where(eq(businesses.id, b.id));
  revalidatePath(`/b/${slug}/inbox`, "layout");
  revalidatePath(`/b/${slug}/inbox/settings`);
  return { ok: "Phone settings saved" };
}

/** Spam protection: the block list and the daily AI reply limit. */
export async function updateSpamProtection(slug: string, _: { error?: string; ok?: string } | null, form: FormData) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const lines = (str(form, "blocked") ?? "").split(/[\n,]+/).map((l) => l.replace(/[←#].*$/, "").trim()).filter(Boolean);
  const blocked = lines.map(toE164);
  const bad = lines.find((_, i) => !blocked[i]);
  if (bad) return { error: `"${bad}" isn't a full phone number` };
  const raw = str(form, "aiPerDay");
  const n = raw ? Number(raw) : NaN;
  if (raw && (!Number.isFinite(n) || n < 10 || n > 5000)) return { error: "The daily AI limit should be between 10 and 5000" };
  const phoneSettings: PhoneSettings = { ...(b.phoneSettings ?? {}), blocked: [...new Set(blocked as string[])].slice(0, 500), aiPerDay: raw ? Math.round(n) : undefined, confirmLeads: form.get("confirmLeads") === "on" ? undefined : false };
  await db.update(businesses).set({ phoneSettings }).where(eq(businesses.id, b.id));
  revalidatePath(`/b/${slug}/inbox/settings`);
  return { ok: `Spam protection saved${blocked.length ? `: ${blocked.length} blocked number${blocked.length === 1 ? "" : "s"}` : ""}` };
}

/** Block the number of a text conversation: its calls are rejected and its texts ignored. */
export async function blockConversationNumber(slug: string, conversationId: string) {
  await requireBusiness(slug, "manage_business");
  const { business: b, conv } = await inboxConversation(slug, conversationId);
  if (conv.channel !== "sms" && conv.channel !== "whatsapp") return;
  const n = toE164(conv.address ?? "");
  if (!n) return;
  const blocked = [...new Set([...(b.phoneSettings?.blocked ?? []), n])];
  await db.update(businesses).set({ phoneSettings: { ...(b.phoneSettings ?? {}), blocked } }).where(eq(businesses.id, b.id));
  await db.update(chatConversations).set({ aiPaused: true }).where(eq(chatConversations.id, conv.id));
  revalidatePath(`/b/${slug}/inbox`, "layout");
  revalidatePath(`/b/${slug}/inbox/settings`);
}

export async function updateEmailSettings(slug: string, _: { error?: string; ok?: string } | null, form: FormData) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const emailOk = (v: string | null) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  const inboundAddress = str(form, "inboundAddress")?.toLowerCase() ?? null;
  const fromAddress = str(form, "fromAddress")?.toLowerCase() ?? null;
  if (!emailOk(inboundAddress) || !emailOk(fromAddress)) return { error: "Enter valid email addresses" };
  if (inboundAddress) {
    const others = await db.select({ name: businesses.name }).from(businesses).where(sql`lower(${businesses.emailSettings}->>'inboundAddress') = ${inboundAddress} and ${businesses.id} <> ${b.id}`);
    if (others.length) return { error: `${inboundAddress} is already used by ${others[0].name}` };
  }
  const emailSettings: EmailSettings = {
    inboundAddress: inboundAddress ?? undefined,
    fromAddress: fromAddress ?? undefined,
    fromName: str(form, "fromName") ?? undefined,
    aiReplies: form.get("aiReplies") === "on",
    signature: (str(form, "signature") ?? "").slice(0, 600) || undefined,
    blockedSenders: parseBlocked(String(form.get("blockedSenders") ?? "")),
  };
  await db.update(businesses).set({ emailSettings }).where(eq(businesses.id, b.id));
  revalidatePath(`/b/${slug}/inbox`, "layout");
  revalidatePath(`/b/${slug}/inbox/settings`);
  return { ok: "Email settings saved" };
}

/* ---------- link to the website project (owner) ---------- */

export async function setWebsiteUrl(_: { error?: string; ok?: string } | null, form: FormData) {
  await requirePermission("manage_business");
  const raw = str(form, "websiteUrl");
  const url = normalizeSiteUrl(raw);
  if (raw && !url) return { error: "Enter the website project's address, e.g. https://aam-nucleus-site.vercel.app" };
  if (!url) {
    await db.delete(appSettings).where(eq(appSettings.key, "website_url"));
  } else {
    await db
      .insert(appSettings)
      .values({ key: "website_url", value: url })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: url, updatedAt: new Date() } });
  }
  revalidatePath("/", "layout");
  return { ok: url ? `Linked to ${url.replace(/^https?:\/\//, "")}` : "Website link removed" };
}

/** Checks both directions: the website responds, and it reads this business's content from this Nucleus. */
export async function testWebsiteLink(slug: string, _: { error?: string; ok?: string } | null) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const base = await websiteBaseUrl();
  if (!base) return { error: "Enter the website project's address first." };
  try {
    const res = await fetch(previewLink(base, b),  { cache: "no-store", redirect: "follow", signal: AbortSignal.timeout(10000) });
    const html = await res.text();
    if (!res.ok) return { error: `The website answered with an error (${res.status}). Check its latest deployment in Vercel.` };
    if (html.includes("This website isn") || html.includes("Website preview"))
      return { error: "The website loads but didn't pick this business. Redeploy the website project, then test again." };
    if (b.formEnabled && !html.includes(b.formKey))
      return { error: `The website loads, but it isn't reading from this Nucleus. In Vercel, set NUCLEUS_URL on the website project to this Nucleus address, then redeploy.` };
    return { ok: `Connected: the website shows ${b.name} and sends its quote requests here.` };
  } catch {
    return { error: "Couldn't reach the website. Check the address and that its deployment is Ready in Vercel." };
  }
}


/* ---------- social channels (owner) ---------- */

export async function updateSocialLinks(slug: string, _: { error?: string; ok?: string } | null, form: FormData) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const social: Record<string, string> = {};
  const bad: string[] = [];
  for (const ch of SOCIAL_CHANNELS) {
    const raw = str(form, `social_${ch.key}`);
    if (!raw) continue;
    const url = normalizeSocialUrl(ch.key, raw);
    if (url) social[ch.key] = url;
    else bad.push(ch.name);
  }
  if (bad.length) return { error: `These don't look like ${bad.join(", ")} links. Copy the address from your profile page.` };
  await db.update(businesses).set({ site: { ...(b.site ?? {}), social } }).where(eq(businesses.id, b.id));
  revalidatePath(`/b/${slug}/social`, "layout");
  return { ok: `Saved ${Object.keys(social).length} profile link${Object.keys(social).length === 1 ? "" : "s"}. They appear on your website within about a minute.` };
}

/* ---------- social stats (owner) ---------- */

export async function connectYouTube(slug: string, _: { error?: string; ok?: string } | null, form: FormData) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  if (!youtubeConfigured()) return { error: "Add YOUTUBE_API_KEY in Vercel first (see the setup steps below)." };
  try {
    const ch = await findYouTubeChannel(str(form, "channel") ?? "");
    await upsertAccount(b.id, "youtube", { externalId: ch.id, name: ch.name });
    const [r] = await syncBusinessSocial(b).then((rs) => rs.filter((x) => x.channel === "youtube"));
    revalidatePath(`/b/${slug}/social`, "layout");
    return r?.ok === false ? { error: `Connected ${ch.name}, but syncing failed: ${r.error}` } : { ok: `Connected ${ch.name}.` };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't connect YouTube." };
  }
}

export async function syncSocialNow(slug: string, _: { error?: string; ok?: string } | null) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const results = await syncBusinessSocial(b);
  revalidatePath(`/b/${slug}/social`, "layout");
  if (!results.length) return { error: "Nothing connected yet." };
  const failed = results.filter((r) => !r.ok);
  return failed.length ? { error: `Updated ${results.length - failed.length} of ${results.length}. Problems: ${failed.map((f) => `${f.channel}: ${f.error}`).join(" · ")}` } : { ok: `Updated ${results.length} connected account${results.length === 1 ? "" : "s"}.` };
}

export async function disconnectSocial(slug: string, channel: string) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  await removeAccount(b.id, channel);
  revalidatePath(`/b/${slug}/social`, "layout");
}

/** Pick which Google location / Facebook Page to track when the account has several. */
export async function chooseSocialAccount(slug: string, channel: "google" | "facebook", form: FormData) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const choice = str(form, "choice");
  const [acc] = await db.select().from(socialAccounts).where(and(eq(socialAccounts.businessId, b.id), eq(socialAccounts.channel, channel)));
  if (!acc || !choice) return;
  const choices = JSON.parse(acc.meta?.choices ?? "[]") as { id: string; name: string; token?: string; ig?: string | null }[];
  const c = choices.find((x) => x.id === choice);
  if (!c) return;
  if (channel === "google") {
    await db.update(socialAccounts).set({ externalId: c.id, name: c.name, lastError: null }).where(eq(socialAccounts.id, acc.id));
  } else {
    await db.update(socialAccounts).set({ externalId: c.id, name: c.name, accessToken: c.token ?? acc.accessToken, lastError: null }).where(eq(socialAccounts.id, acc.id));
    if (c.ig) await db.insert(socialAccounts).values({ businessId: b.id, channel: "instagram", externalId: c.ig, name: `${c.name} (Instagram)`, accessToken: c.token ?? acc.accessToken })
      .onConflictDoUpdate({ target: [socialAccounts.businessId, socialAccounts.channel], set: { externalId: c.ig, name: `${c.name} (Instagram)`, accessToken: c.token ?? acc.accessToken, lastError: null } });
    else await removeAccount(b.id, "instagram");
  }
  await syncBusinessSocial(b);
  revalidatePath(`/b/${slug}/social`, "layout");
}

/** Numbers typed in by hand for channels without an API (HomeStars, Houzz, TikTok…), or to fill gaps. */
export async function saveManualStats(slug: string, _: { error?: string; ok?: string } | null, form: FormData) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const channel = str(form, "channel") ?? "";
  if (!SOCIAL_CHANNELS.some((c) => c.key === channel)) return { error: "Pick a channel" };
  const n = (k: string) => {
    const v = str(form, k);
    if (v === null) return null;
    const x = Number(v.replace(/[,\s]/g, ""));
    return Number.isFinite(x) && x >= 0 ? x : NaN;
  };
  const vals = { followers: n("followers"), views: n("views"), likes: n("likes"), comments: n("comments"), reviewsCount: n("reviewsCount"), rating: n("rating") };
  if (Object.values(vals).some((v) => Number.isNaN(v))) return { error: "Numbers only, please" };
  if (vals.rating !== null && (vals.rating < 1 || vals.rating > 5)) return { error: "Rating should be between 1 and 5" };
  if (Object.values(vals).every((v) => v === null)) return { error: "Enter at least one number" };
  await saveStats(b.id, channel, vals, "manual");
  revalidatePath(`/b/${slug}/social`, "layout");
  return { ok: `Saved today's numbers for ${SOCIAL_CHANNELS.find((c) => c.key === channel)!.name}.` };
}

/* ---------- alerts, review requests, sales tax (owner) ---------- */

const lines = (form: FormData, k: string) => (str(form, k) ?? "").split(/[\n,;]+/).map((l) => l.trim()).filter(Boolean);

export async function updateAlertSettings(slug: string, _: { error?: string; ok?: string } | null, form: FormData) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const phones = lines(form, "phones").map(toE164);
  if (phones.some((p) => !p)) return { error: "Each phone should be a full number, e.g. (613) 555-0199" };
  const emails = lines(form, "emails").map((e) => e.toLowerCase());
  if (emails.some((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) return { error: "Check the email addresses" };
  const alertSettings: AlertSettings = {
    phones: phones as string[], emails,
    newLead: form.get("newLead") === "on", booking: form.get("booking") === "on",
    voicemail: form.get("voicemail") === "on", needsReply: form.get("needsReply") === "on", marketing: form.get("marketing") === "on", quote: form.get("quote") === "on",
  };
  await db.update(businesses).set({ alertSettings }).where(eq(businesses.id, b.id));
  revalidatePath(`/b/${slug}/settings`);
  return { ok: "Alert settings saved" };
}

export async function sendTestAlert(slug: string, _: { error?: string; ok?: string } | null) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const s = await alertSettings(b);
  if (!s.phones.length && !s.emails.length) return { error: "Add a phone or email first" };
  const r = await notify(b, "newLead", { title: "Test alert from Nucleus", detail: "If you got this, alerts are working.", path: `/b/${b.slug}/settings` });
  return r.sent ? { ok: `Sent ${r.sent} test alert${r.sent === 1 ? "" : "s"}. Check your phone and inbox.` } : { error: "Nothing was sent. Texts need Twilio and this business's number set up (Inbox → Settings); emails need Postmark and a business email." };
}

export async function updateReviewSettings(slug: string, _: { error?: string; ok?: string } | null, form: FormData) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const link = str(form, "link");
  if (link && !/^https:\/\/\S+\.\S+/.test(link)) return { error: "The Google review link should start with https://" };
  const facebookLink = str(form, "facebookLink");
  if (facebookLink && !/^https:\/\/([\w-]+\.)*(facebook\.com|fb\.com|fb\.me)\/\S*/i.test(facebookLink)) return { error: "The Facebook review link should be a facebook.com address starting with https://" };
  const enabled = form.get("enabled") === "on";
  const days = Number(str(form, "reminderDays") ?? "3");
  const reviewSettings: ReviewSettings = {
    enabled, link: link ?? undefined, facebookLink: facebookLink ?? undefined, sms: form.get("sms") === "on", email: form.get("email") === "on",
    message: (str(form, "message") ?? "").slice(0, 400) || undefined,
    reminderDays: Number.isFinite(days) ? Math.min(30, Math.max(0, Math.round(days))) : 3,
  };
  await db.update(businesses).set({ reviewSettings }).where(eq(businesses.id, b.id));
  revalidatePath(`/b/${slug}`, "layout");
  return { ok: enabled ? "Review requests are on" : "Review requests are off" };
}

export async function updateTaxSettings(slug: string, _: { error?: string; ok?: string } | null, form: FormData) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const preset = str(form, "preset");
  let label = str(form, "taxLabel");
  let rate = str(form, "taxRate");
  if (preset && preset !== "custom") [label, rate] = preset.split("|");
  const r = rate === null ? null : Number(rate);
  if (r !== null && (!Number.isFinite(r) || r < 0 || r > 30)) return { error: "Tax rate should be a percentage between 0 and 30" };
  await db.update(businesses).set({ taxLabel: label || null, taxRate: r === null || r === 0 ? null : String(r) }).where(eq(businesses.id, b.id));
  revalidatePath(`/b/${slug}`, "layout");
  return { ok: r ? `New invoices will add ${label || "tax"} at ${r}%` : "No tax will be added to new invoices" };
}

export async function sendReviewRequestNow(slug: string, jobId: string, _: { error?: string; ok?: string } | null) {
  const { business: b } = await requireBusiness(slug);
  const r = await sendReviewRequest(b, jobId, { force: true });
  revalidatePath(`/b/${slug}/jobs`);
  return "error" in r && r.error ? { error: r.error } : { ok: `Review request sent by ${channelsText((r as { channels: string[] }).channels)}.` };
}

/* ---------- project photos (owner) ---------- */

export async function updatePhoto(slug: string, id: string, form: FormData) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const kind = ["before", "after", "photo"].includes(str(form, "kind") ?? "") ? (str(form, "kind") as "before" | "after" | "photo") : "photo";
  await db
    .update(schema.projectPhotos)
    .set({ caption: (str(form, "caption") ?? "").slice(0, 200) || null, serviceSlug: str(form, "service"), areaSlug: str(form, "area"), kind })
    .where(and(eq(schema.projectPhotos.id, id), eq(schema.projectPhotos.businessId, b.id)));
  if (form.has("pair")) await pairPhoto(b.id, id, kind, str(form, "pair"));
  revalidatePath(`/b/${slug}/social/photos`);
}

/**
 * Links a before photo with its after photo (both point at each other) so the website shows
 * them as a drag slider. Only a before and an after of the same business can pair; anything
 * else, or an empty choice, unlinks the photo. Each photo has at most one partner.
 */
async function pairPhoto(businessId: string, id: string, kind: "before" | "after" | "photo", partnerId: string | null) {
  const p = schema.projectPhotos;
  const mine = and(eq(p.businessId, businessId), or(eq(p.id, id), eq(p.pairId, id)));
  let partner: { id: string } | undefined;
  if (partnerId && partnerId !== id && kind !== "photo") {
    [partner] = await db.select({ id: p.id }).from(p).where(and(eq(p.id, partnerId), eq(p.businessId, businessId), eq(p.kind, kind === "before" ? "after" : "before")));
  }
  // Clear old links on both sides before setting the new pair.
  await db.update(p).set({ pairId: null }).where(mine);
  if (!partner) return;
  await db.update(p).set({ pairId: null }).where(and(eq(p.businessId, businessId), or(eq(p.id, partner.id), eq(p.pairId, partner.id))));
  await db.update(p).set({ pairId: partner.id }).where(eq(p.id, id));
  await db.update(p).set({ pairId: id }).where(eq(p.id, partner.id));
}

export async function movePhoto(slug: string, id: string, direction: "up" | "down") {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const list = await db.select({ id: schema.projectPhotos.id }).from(schema.projectPhotos).where(eq(schema.projectPhotos.businessId, b.id)).orderBy(desc(schema.projectPhotos.sortOrder));
  const i = list.findIndex((p) => p.id === id);
  const j = direction === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  for (const [k, p] of list.entries()) await db.update(schema.projectPhotos).set({ sortOrder: list.length - k }).where(eq(schema.projectPhotos.id, p.id));
  revalidatePath(`/b/${slug}/social/photos`);
}

export async function deletePhoto(slug: string, id: string) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  await db.delete(schema.projectPhotos).where(and(eq(schema.projectPhotos.id, id), eq(schema.projectPhotos.businessId, b.id)));
  revalidatePath(`/b/${slug}/social/photos`);
}

/**
 * The lead page's "Who is this?" box: someone who texted or called in has only their number on
 * file and a placeholder title ("Text message"). Saves their name, and what the job is, so texts
 * say "Hi Sarah, here's your quote for Kitchen repaint" instead of their number. Fills the title
 * into the request and into quotes and the job that still carry the placeholder.
 */
export async function fillInBasics(slug: string, leadId: string, _: { error?: string; ok?: string } | null, form: FormData) {
  const { business: b } = await requireBusiness(slug);
  const [lead] = await db.select().from(leads).where(and(eq(leads.id, leadId), eq(leads.businessId, b.id)));
  if (!lead) return { error: "Not found." };
  const first = realName(str(form, "firstName"));
  const last = realName(str(form, "lastName"));
  const title = (str(form, "title") ?? "").slice(0, 200);
  if (!first && !title) return { error: "Add their first name or what the job is." };
  if (form.has("firstName") && str(form, "firstName") && !first) return { error: "That doesn't look like a name." };
  if (first) await db.update(contacts).set({ firstName: first.slice(0, 100), ...(last ? { lastName: last.slice(0, 100) } : {}) }).where(and(eq(contacts.id, lead.contactId), eq(contacts.businessId, b.id)));
  if (title && isPlaceholderTitle(lead.title)) {
    const old = lead.title;
    await db.update(leads).set({ title }).where(eq(leads.id, lead.id));
    await db.update(schema.quotes).set({ title }).where(and(eq(schema.quotes.leadId, lead.id), eq(schema.quotes.title, old)));
    const [c] = await db.select().from(contacts).where(eq(contacts.id, lead.contactId));
    for (const j of await db.select({ id: schema.jobs.id, name: schema.jobs.name }).from(schema.jobs).where(eq(schema.jobs.leadId, lead.id))) {
      const head = j.name.split(" – ")[0];
      if (isGenericTitle(head, b.trade)) await db.update(schema.jobs).set({ name: `${title} – ${realName(c?.lastName) || realName(c?.firstName) || c?.phone || "Customer"}` }).where(eq(schema.jobs.id, j.id));
    }
  }
  await refreshJobNames(lead.contactId);
  revalidatePath(`/b/${slug}`, "layout");
  return { ok: "Saved. Texts will now use this." };
}

/**
 * "This is them": the person behind a number-only request is a past customer. Merges the
 * number's record into theirs (same business), or takes their name from another business.
 */
export async function linkToCustomer(slug: string, leadId: string, form: FormData) {
  const { business: b, businesses, user } = await requireBusiness(slug);
  const [lead] = await db.select().from(leads).where(and(eq(leads.id, leadId), eq(leads.businessId, b.id)));
  if (!lead) return;
  const [target] = await db.select().from(contacts).where(eq(contacts.id, String(form.get("contactId") ?? "")));
  if (!target || !realName(target.firstName)) return;
  if (target.businessId === b.id) await mergeContacts(b.id, lead.contactId, target.id);
  else if (user.role === "owner" || businesses.some((x) => x.id === target.businessId)) {
    const [c] = await db.select().from(contacts).where(eq(contacts.id, lead.contactId));
    if (c) await copyIdentity(c, target);
  }
  revalidatePath(`/b/${slug}`, "layout");
  redirect(`/b/${slug}/leads/${leadId}`);
}

/** Match every number-only customer in this business to past customers with the same number or email. */
export async function matchPastCustomers(slug: string, _: { error?: string; ok?: string } | null) {
  const { business: b, businesses, user } = await requireBusiness(slug);
  const all = user.role === "owner" ? await db.select({ id: schema.businesses.id, name: schema.businesses.name, slug: schema.businesses.slug }).from(schema.businesses) : businesses;
  const r = await matchAllPast(b, all);
  revalidatePath(`/b/${slug}`, "layout");
  if (!r.merged && !r.named) return { ok: r.left ? `No exact matches. ${r.left} customer${r.left === 1 ? " is" : "s are"} still number-only; open their request to look them up by name.` : "Every customer already has a name." };
  return { ok: [r.merged && `Linked ${r.merged} to past customers`, r.named && `named ${r.named} from your other businesses`].filter(Boolean).join(", ") + (r.left ? `. ${r.left} still number-only.` : ".") };
}

/** The walkthrough times the team can do (Schedule page). Times outside the shown days are kept. */
export async function saveWalkTimes(slug: string, shown: string[], _: { error?: string; ok?: string } | null, form: FormData) {
  const { business: b } = await requireBusiness(slug);
  const ticked = form.getAll("t").map(String).filter((t) => !Number.isNaN(Date.parse(t)));
  const now = Date.now();
  const kept = (b.assistant?.walkTimes ?? []).filter((t) => !shown.includes(t) && Date.parse(t) > now);
  const walkTimes = [...new Set([...kept, ...ticked])].filter((t) => Date.parse(t) > now).sort().slice(0, 600);
  const [cur] = await db.select({ assistant: businesses.assistant }).from(businesses).where(eq(businesses.id, b.id));
  await db.update(businesses).set({ assistant: { ...cur?.assistant, walkTimes } }).where(eq(businesses.id, b.id));
  revalidatePath(`/b/${slug}`, "layout");
  return { ok: `Saved. ${ticked.length} walkthrough time${ticked.length === 1 ? "" : "s"} open in these days.` };
}

/** "someone@x.com" or "@x.com" (a whole domain), one per line or comma-separated. */
function parseBlocked(raw: string) {
  const list = raw.toLowerCase().split(/[\s,;]+/).map((x) => x.trim()).filter((x) => /^([^\s@]+)?@[^\s@]+\.[^\s@]+$/.test(x));
  return list.length ? [...new Set(list)].slice(0, 200) : undefined;
}

/** Tracking numbers: extra Twilio numbers, each tagged with the lead source it's advertised on. */
export async function saveTrackingNumbers(slug: string, _: { error?: string; ok?: string } | null, form: FormData) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const out: { number: string; source: string; label?: string }[] = [];
  const sources = schema.leadSource.enumValues as readonly string[];
  for (let i = 0; i < 8; i++) {
    const raw = str(form, `tn_${i}`);
    if (!raw) continue;
    const n = toE164(raw);
    if (!n) return { error: `"${raw}" isn't a full phone number` };
    const source = String(form.get(`ts_${i}`) ?? "other");
    if (!sources.includes(source)) return { error: "Pick a source for each number" };
    if (n === b.phoneSettings?.number) return { error: "That's your main number: add a different Twilio number for tracking" };
    const others = await db.select({ name: businesses.name }).from(businesses).where(sql`${businesses.id} <> ${b.id} and (${businesses.phoneSettings}->>'number' = ${n} or coalesce(${businesses.phoneSettings}->'trackingNumbers', '[]'::jsonb) @> ${JSON.stringify([{ number: n }])}::jsonb)`);
    if (others.length) return { error: `${raw} is already used by ${others[0].name}` };
    out.push({ number: n, source, label: (str(form, `tl_${i}`) ?? "").slice(0, 60) || undefined });
  }
  const phoneSettings: PhoneSettings = { ...(b.phoneSettings ?? {}), trackingNumbers: out.length ? out : undefined };
  await db.update(businesses).set({ phoneSettings }).where(eq(businesses.id, b.id));
  revalidatePath(`/b/${slug}/inbox/settings`);
  return { ok: out.length ? `Saved ${out.length} tracking number${out.length === 1 ? "" : "s"}` : "Tracking numbers removed" };
}
