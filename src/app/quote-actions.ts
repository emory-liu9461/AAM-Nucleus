"use server";

import { nextInvoiceNumber, withTax } from "@/lib/invoice-new";
import { jobQuote } from "@/lib/checklist";
import { availableReward, reserveReward, rewardDiscount } from "@/lib/referrals";
import type { QuoteItems } from "@/db/schema";
import { quotePlace, quoteSendChecks } from "@/lib/quote-check";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import type { QuoteSettings } from "@/db/schema";
import { requireBusiness } from "@/lib/session";
import { buildQuote } from "@/lib/auto-quote";
import { cleanOptions, optionTotals, withOption } from "@/lib/quote-options";
import { canQuote, scopeItems, scopeText } from "@/lib/job-scope";
import { PAYMENT_PRESETS, cleanItems, cleanPaymentPlan, paymentSchedule, quoteTotals } from "@/lib/quote-math";
import { acceptQuote, canApproveRevision, nextQuoteNumber, quoteSettings, revisionNumber, repairAcceptedQuote, splitQuoteJob } from "@/lib/quotes";
import { appBase, toE164, twilioConfigured } from "@/lib/twilio";
import { phoneSettings, sendBusinessSms, smsConversation } from "@/lib/sms";
import { emailConversation, emailSettings, postmarkConfigured, sendBusinessEmail } from "@/lib/email";
import { moneyExact } from "@/lib/format";
import { notify } from "@/lib/alerts";
import { greetingName, isPlaceholderTitle, shownTitle, takeName } from "@/lib/names";
import { syncJobPaid } from "@/lib/job-paid";
import { prefsFrom } from "@/lib/schedule-confirm";
import { geocode, travelTo } from "@/lib/maps";
import { travelFor } from "@/lib/quote-travel";
import { projectPlace } from "@/lib/place";
import { awardProvider } from "@/lib/providers";

// Quotes show costs and margins, so only owners and managers build, approve and send them.
const { quotes, leads, contacts, businesses } = schema;
const refresh = (slug: string) => revalidatePath(`/b/${slug}`, "layout");

export async function createQuote(slug: string, leadId: string) {
  const { business: b, user } = await requireBusiness(slug, "view_financials");
  const [lead] = await db.select().from(leads).where(and(eq(leads.id, leadId), eq(leads.businessId, b.id)));
  if (!lead) throw new Error("Lead not found");
  // Quoting waits for a defined job: the work scope marked complete (with or without a walkthrough), or a standard job
  // (house cleaning: 2,000 sq ft, light clean) the customer's own answers cover.
  if (!canQuote(lead.scope)) redirect(`/b/${slug}/leads/${lead.id}?quote=describe#describe`);
  const q = await buildQuote(b, lead, { userId: user.id });
  refresh(slug);
  redirect(`/b/${slug}/quotes/${q.id}`);
}

/** Save the builder. Editing an approved (not yet sent) quote sends it back for approval. */
export async function saveQuote(slug: string, quoteId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "view_financials");
  const [q] = await db.select().from(quotes).where(and(eq(quotes.id, quoteId), eq(quotes.businessId, b.id)));
  if (!q) return { error: "Quote not found." };
  if (q.status === "sent" || q.status === "accepted" || q.status === "declined") return { error: "This quote has gone to the customer. Make a new quote to change it." };
  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get("items") ?? "{}"));
  } catch {
    return { error: "Couldn't read the quote lines." };
  }
  const items = cleanItems(raw);
  let rawPlan: unknown = null;
  try {
    rawPlan = JSON.parse(String(form.get("paymentPlan") ?? "null"));
  } catch {
    return { error: "Couldn't read the payment schedule." };
  }
  const paymentPlan = cleanPaymentPlan(rawPlan);
  if ("error" in paymentPlan) return { error: paymentPlan.error };
  const marginType = form.get("marginType") === "amount" ? "amount" : "percent";
  const marginValue = String(Math.max(0, Number(form.get("marginValue")) || 0));
  if (marginType === "percent" && Number(marginValue) >= 95) return { error: "A profit margin has to be under 95% of the price." };
  const discountType = form.get("discountType") === "amount" ? "amount" : "percent";
  const discountValue = String(Math.max(0, Number(form.get("discountValue")) || 0));
  if (discountType === "percent" && Number(discountValue) > 100) return { error: "A discount can't be more than 100%." };
  const includeTax = form.get("includeTax") !== "off";
  const t = quoteTotals(items, { marginType, marginValue, discountType, discountValue, includeTax, taxRate: b.taxRate });
  const title = String(form.get("title") ?? "").trim().slice(0, 200) || q.title;
  const validUntil = /^\d{4}-\d{2}-\d{2}$/.test(String(form.get("validUntil"))) ? String(form.get("validUntil")) : q.validUntil;
  const daysRaw = Math.round(Number(form.get("estimatedDays")));
  const estimatedDays = form.has("estimatedDays") ? (daysRaw >= 1 && daysRaw <= 365 ? daysRaw : null) : q.estimatedDays;
  await db
    .update(quotes)
    .set({
      estimatedDays,
      title, scope: String(form.get("scope") ?? "").trim().slice(0, 5000) || null, items, paymentPlan, marginType, marginValue,
      discountType, discountValue, discount: t.discount, includeTax,
      cost: t.cost, listPrice: t.listPrice, price: t.price, taxLabel: includeTax && b.taxRate ? `${b.taxLabel || "Tax"} ${Number(b.taxRate)}%` : null, taxAmount: t.tax, total: t.total,
      validUntil, status: "draft", approvedAt: null, approvedById: null, updatedAt: new Date(),
    })
    .where(eq(quotes.id, q.id));
  refresh(slug);
  return { ok: `${q.status === "approved" ? "Saved. It needs approving again before it can be sent." : "Saved."} Total ${moneyExact(t.total)}${t.tax ? " incl. tax" : ""}.${t.profit < 0 ? " Warning: the price is below your cost." : ""}` };
}

export async function approveQuote(slug: string, quoteId: string, form?: FormData) {
  const { business: b, user } = await requireBusiness(slug, "view_financials");
  // A new price for a booked job is approved by a manager other than the person who made it (or an owner).
  const [q] = await db.select().from(quotes).where(and(eq(quotes.id, quoteId), eq(quotes.businessId, b.id)));
  if (q && !canApproveRevision(user, q)) throw new Error("Another manager or an owner approves a price change.");
  // The margin and numbers: never below cost, and any other gap only once someone says they've checked it.
  if (q && q.status === "draft") {
    const off = (await quoteSendChecks(b, q)).filter((x) => !x.ok);
    const blocking = off.filter((x) => x.blocks);
    if (blocking.length) throw new Error(`Fix before approving: ${blocking.map((x) => x.label).join(", ")}.`);
    if (off.length && form?.get("ackChecks") !== "on") throw new Error("Check the margin and numbers and tick that you have before approving.");
  }
  // A quote needs its scope of work (what's included) before it can be approved and go out.
  await db.update(quotes).set({ status: "approved", approvedById: user.id, approvedAt: new Date(), updatedAt: new Date() }).where(and(eq(quotes.id, quoteId), eq(quotes.businessId, b.id), eq(quotes.status, "draft"), sql`trim(coalesce(${quotes.scope}, '')) <> ''`));
  refresh(slug);
}

/**
 * Change a booked job's price: a new quote (copied from the one the customer accepted) that a
 * manager approves and the customer accepts. The contract only changes when they accept it.
 */
export async function reviseJobPrice(slug: string, jobId: string) {
  const { business: b, user } = await requireBusiness(slug, "view_financials");
  const [job] = await db.select().from(schema.jobs).where(and(eq(schema.jobs.id, jobId), eq(schema.jobs.businessId, b.id)));
  if (!job) throw new Error("Job not found");
  const [open] = await db.select({ id: quotes.id }).from(quotes).where(and(eq(quotes.jobId, job.id), eq(quotes.revisesJob, true), sql`${quotes.status} in ('draft','approved','sent')`)).orderBy(desc(quotes.createdAt)).limit(1);
  if (open) redirect(`/b/${slug}/quotes/${open.id}`);
  const base = await jobQuote(job, ["accepted"]);
  const s = quoteSettings(b);
  const valid = new Date(Date.now() + s.validDays * 864e5).toISOString().slice(0, 10);
  const items = base?.items ?? { labour: [], materials: [], other: [{ description: "Agreed price", amount: job.contractValue / 100 }] };
  const opts = base
    ? { marginType: base.marginType, marginValue: base.marginValue, discountType: base.discountType, discountValue: base.discountValue, includeTax: base.includeTax, taxRate: b.taxRate }
    : { marginType: "amount" as const, marginValue: "0", includeTax: true, taxRate: b.taxRate };
  const t = quoteTotals(items, opts);
  const [q] = await db
    .insert(quotes)
    .values({
      businessId: b.id, leadId: job.leadId, contactId: job.contactId, jobId: job.id, revisesJob: true, number: await revisionNumber(b, job),
      title: base?.title ?? job.name, scope: base?.scope ?? null, items, paymentPlan: base?.paymentPlan ?? s.paymentPlan,
      marginType: opts.marginType, marginValue: String(opts.marginValue), discountType: base?.discountType ?? "percent", discountValue: base?.discountValue ?? "0", discount: t.discount, includeTax: opts.includeTax,
      cost: t.cost, listPrice: t.listPrice, price: t.price, taxLabel: opts.includeTax && b.taxRate ? `${b.taxLabel || "Tax"} ${Number(b.taxRate)}%` : null, taxAmount: t.tax, total: t.total,
      validUntil: valid, createdById: user.id,
    })
    .returning({ id: quotes.id });
  refresh(slug);
  redirect(`/b/${slug}/quotes/${q.id}`);
}

export async function reopenQuote(slug: string, quoteId: string) {
  const { business: b } = await requireBusiness(slug, "view_financials");
  await db.update(quotes).set({ status: "draft", approvedAt: null, approvedById: null, updatedAt: new Date() }).where(and(eq(quotes.id, quoteId), eq(quotes.businessId, b.id), eq(quotes.status, "approved")));
  refresh(slug);
}

/** Text and/or email the customer their quote link. Only approved quotes go out. */
export async function sendQuote(slug: string, quoteId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user } = await requireBusiness(slug, "view_financials");
  if (!user.canSendQuotes) return { error: "You don't have permission to send quotes. Ask an owner (Team → Can send quotes)." };
  const [row] = await db.select({ q: quotes, c: contacts }).from(quotes).innerJoin(contacts, eq(contacts.id, quotes.contactId)).where(and(eq(quotes.id, quoteId), eq(quotes.businessId, b.id)));
  if (!row) return { error: "Quote not found." };
  const { q, c } = row;
  if (q.status === "draft") return { error: "Approve the quote before sending it." };
  if (!(await quotePlace(q))) return { error: "Add the job's street address and town (at the top of the quote) before sending." };
  if (!q.scope?.trim()) return { error: "Add the scope of work (What's included) and save the quote before sending it." };
  if (q.status === "accepted" || q.status === "declined") return { error: `This quote was already ${q.status}.` };
  const link = `${appBase(await headers())}/q/${q.token}`;
  const named = (await takeName(c.id, form)) || c.firstName;
  const what = isPlaceholderTitle(q.title) ? ` for your ${shownTitle(q.title, b.trade).toLowerCase()}` : ` for ${q.title}`;
  const text = q.revisesJob
    ? `Hi ${greetingName({ firstName: named })}, the price for your ${shownTitle(q.title, b.trade).toLowerCase()} with ${b.name} has changed. Here's the updated quote: ${moneyExact(q.total)}${q.taxAmount ? " incl. tax" : ""}. Please review and accept it online: ${link}`
    : `Hi ${greetingName({ firstName: named })}, here's your quote from ${b.name}${what}: ${moneyExact(q.total)}${q.taxAmount ? " incl. tax" : ""}. View the details and accept it online: ${link}`;
  const used: string[] = [];
  const problems: string[] = [];
  const phone = toE164(c.phone);
  if (form.get("sms") === "on" && phone && !c.smsOptOut && phoneSettings(b).number && twilioConfigured()) {
    const conv = await smsConversation(b, phone, c, q.leadId);
    const r = await sendBusinessSms(b, phone, text, { conversationId: conv.id, contactId: c.id, author: "staff", sentById: user.id });
    if ("error" in r && r.error) problems.push(r.error);
    else used.push("text");
  }
  if (form.get("email") === "on" && c.email && emailSettings(b).fromAddress && postmarkConfigured()) {
    const conv = await emailConversation(b, c.email.toLowerCase(), c, q.leadId);
    const r = await sendBusinessEmail(b, c.email, `Your quote from ${b.name}: ${shownTitle(q.title, b.trade)}`, text, { conversationId: conv.id, contactId: c.id, author: "staff", sentById: user.id });
    if ("error" in r && r.error) problems.push(r.error);
    else used.push("email");
  }
  if (!used.length) return { error: problems[0] ?? "Couldn't send: no phone/email, or texting and email aren't set up yet. Copy the link and send it yourself, then mark it sent." };
  await markSentNow(b.id, q.id, q.leadId);
  refresh(slug);
  return { ok: `Quote sent by ${used.join(" and ")}.` };
}

/** You sent the link yourself (copied it into your own email or text). */
export async function markQuoteSent(slug: string, quoteId: string) {
  const { business: b, user } = await requireBusiness(slug, "view_financials");
  if (!user.canSendQuotes) throw new Error("You don't have permission to send quotes");
  const [q] = await db.select().from(quotes).where(and(eq(quotes.id, quoteId), eq(quotes.businessId, b.id)));
  if (q && !(await quotePlace(q))) throw new Error("Add the job's street address and town (at the top of the quote) before sending.");
  if (q && q.status === "approved" && q.scope?.trim()) await markSentNow(b.id, q.id, q.leadId);
  refresh(slug);
}

async function markSentNow(businessId: string, quoteId: string, leadId: string | null) {
  await db.update(quotes).set({ status: "sent", sentAt: new Date(), updatedAt: new Date() }).where(eq(quotes.id, quoteId));
  // The lead moves to "Estimate sent" (unless it's further along).
  if (leadId) await db.update(leads).set({ stage: "estimate_sent" }).where(and(eq(leads.id, leadId), eq(leads.businessId, businessId), sql`${leads.stage} in ('new','contacted','site_visit')`));
}

export async function deleteQuote(slug: string, quoteId: string) {
  const { business: b } = await requireBusiness(slug, "view_financials");
  const [q] = await db.delete(quotes).where(and(eq(quotes.id, quoteId), eq(quotes.businessId, b.id), sql`${quotes.status} in ('draft','approved')`)).returning({ leadId: quotes.leadId, jobId: quotes.jobId, revisesJob: quotes.revisesJob });
  refresh(slug);
  if (q?.revisesJob && q.jobId) redirect(`/b/${slug}/jobs/${q.jobId}#details`);
  redirect(q?.leadId ? `/b/${slug}/leads/${q.leadId}` : `/b/${slug}/leads`);
}

/* ---------- the customer's quote page (/q/<token>): accept or decline ---------- */

async function byToken(token: string) {
  if (!/^[a-f0-9]{32}$/.test(token)) return null;
  const [row] = await db.select({ q: quotes, b: businesses }).from(quotes).innerJoin(businesses, eq(businesses.id, quotes.businessId)).where(eq(quotes.token, token));
  return row && row.q.status === "sent" ? row : null; // only quotes that were actually sent
}

export async function customerAcceptQuote(token: string, form: FormData) {
  const row = await byToken(token);
  if (row) {
    if (row.q.validUntil && row.q.validUntil < new Date().toISOString().slice(0, 10)) redirect(`/q/${token}?expired=1`);
    // When they'd like it done: the manager plans around this, then sends the schedule to confirm.
    const p = prefsFrom(form);
    const prefs = "error" in p ? {} : p;
    if (!row.q.revisesJob && Object.keys(prefs).length) await db.update(quotes).set(prefs).where(eq(quotes.id, row.q.id));
    // Good / Better / Best: the upgrade they picked becomes part of the quote (its line, price and tax) before the job is made.
    let q = { ...row.q, ...prefs };
    const pick = Number(form.get("option"));
    const opt = Number.isInteger(pick) && pick >= 0 ? (row.q.options ?? [])[pick] : undefined;
    if (opt) {
      const t = optionTotals(row.q, row.b, opt);
      const items = withOption(row.q.items, opt);
      const scope = `${row.q.scope ?? ""}\n\nUpgrade chosen: ${opt.name}${opt.summary ? `: ${opt.summary}` : ""}`.trim();
      const [u] = await db.update(quotes).set({ ...t, items, scope, chosenOption: pick, updatedAt: new Date() }).where(eq(quotes.id, row.q.id)).returning();
      q = { ...u, ...prefs };
    }
    const jobId = await acceptQuote(row.b, q);
    // A work provider priced it: the job is theirs now.
    if (jobId && !row.q.revisesJob) await awardProvider(row.b, row.q.id, jobId, appBase(await headers()));
  }
  redirect(`/q/${token}`);
}

export async function customerDeclineQuote(token: string, form: FormData) {
  const row = await byToken(token);
  if (row) {
    const reason = String(form.get("reason") ?? "").trim().slice(0, 500);
    await db.update(quotes).set({ status: "declined", declinedAt: new Date(), updatedAt: new Date() }).where(eq(quotes.id, row.q.id));
    await notify(row.b, "needsReply", { title: `Quote declined: ${row.q.number}`, detail: reason ? `Reason: ${reason}` : `"${row.q.title}" was declined online.`, path: `/b/${row.b.slug}/quotes/${row.q.id}` });
  }
  redirect(`/q/${token}`);
}

/* ---------- Settings → Quotes (owner) ---------- */

export async function saveQuoteSettings(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const num = (k: string, max: number) => {
    const v = Number(form.get(k));
    return Number.isFinite(v) && v >= 0 && v <= max ? v : undefined;
  };
  const materials = String(form.get("materials") ?? "")
    .split("\n")
    .map((l) => l.split("|").map((x) => x.trim()))
    .filter(([name]) => name)
    .slice(0, 100)
    .map(([name, unit, cost]) => ({ name: name.slice(0, 100), unit: (unit || "each").slice(0, 30), unitCost: Math.max(0, Number(String(cost ?? "").replace(/[$,]/g, "")) || 0) }));
  const s: QuoteSettings = {
    hourlyCost: num("hourlyCost", 1000),
    perKm: num("perKm", 20),
    fuelUse: num("fuelUse", 100),
    fuelPrice: num("fuelPrice", 20),
    ...(await startPoint(b.quoteSettings ?? {}, String(form.get("startAddress") ?? ""))),
    paymentPlan: PAYMENT_PRESETS.find(([name]) => name === String(form.get("paymentPreset")))?.[1],
    travelMinutes: num("travelMinutes", 600),
    marginPercent: num("marginPercent", 90),
    materials: materials.length ? materials : undefined,
    validDays: num("validDays", 365),
    terms: String(form.get("terms") ?? "").trim().slice(0, 2000) || undefined,
    autoDraft: form.get("autoDraft") === "on",
    financing: {
      on: form.get("financingOn") === "on",
      apr: num("financingApr", 40),
      months: num("financingMonths", 240),
      minTotal: num("financingMin", 1e6),
      note: String(form.get("financingNote") ?? "").trim().slice(0, 300) || undefined,
    },
  };
  await db.update(businesses).set({ quoteSettings: s }).where(eq(businesses.id, b.id));
  refresh(slug);
  if (s.startAddress && s.startLat == null) return { ok: `Saved, but "${s.startAddress}" wasn't found on the map, so distances can't be worked out yet. Try the full street address with the town.` };
  return { ok: "Saved. New quotes use these defaults." };
}

/** The starting location: looked up on the map only when the address changes. */
async function startPoint(old: QuoteSettings, raw: string): Promise<Pick<QuoteSettings, "startAddress" | "startLat" | "startLng">> {
  const startAddress = raw.trim().slice(0, 300);
  if (!startAddress) return {};
  if (startAddress === old.startAddress && old.startLat != null) return { startAddress, startLat: old.startLat, startLng: old.startLng };
  const pt = await geocode(startAddress).catch(() => null);
  return pt ? { startAddress, startLat: pt.lat, startLng: pt.lng } : { startAddress };
}

/**
 * Distance and driving time from the starting location to a job address, for a quote's travel.
 * Saves the address on the customer when they have none.
 */
export async function travelEstimate(slug: string, quoteId: string, address: string): Promise<{ km: number; minutes: number; source: string; to: string } | { error: string }> {
  const { business: b } = await requireBusiness(slug, "view_financials");
  const [q] = await db.select().from(quotes).where(and(eq(quotes.id, quoteId), eq(quotes.businessId, b.id)));
  if (!q) return { error: "Quote not found." };
  const addr = address.trim().slice(0, 300);
  if (addr.length < 4) return { error: "Enter the job address first." };
  const s = quoteSettings(b);
  const r = await travelTo({ address: s.startAddress ?? "", lat: s.startLat ?? null, lng: s.startLng ?? null }, addr);
  if ("error" in r) return r;
  if (q.contactId) {
    await db.update(contacts).set({ address: addr }).where(and(eq(contacts.id, q.contactId), eq(contacts.businessId, b.id), sql`coalesce(${contacts.address}, '') = ''`));
  }
  return { km: r.km, minutes: r.minutes, source: r.source, to: addr };
}

/**
 * Bill one payment of an accepted quote's schedule (e.g. the deposit) on its job: an invoice for
 * that share of the price, with tax added as usual, due on receipt.
 */
export async function invoicePayment(slug: string, quoteId: string, index: number) {
  const { business: b, user } = await requireBusiness(slug, "manage_invoices");
  const [q] = await db.select().from(quotes).where(and(eq(quotes.id, quoteId), eq(quotes.businessId, b.id)));
  if (!q || q.status !== "accepted") throw new Error("Only an accepted quote's payments can be invoiced.");
  const jobId = q.jobId ?? (q.leadId ? (await db.select({ id: schema.jobs.id }).from(schema.jobs).where(eq(schema.jobs.leadId, q.leadId)).limit(1))[0]?.id : undefined);
  if (!jobId) throw new Error("This quote has no job yet.");
  const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, jobId));
  const plan = q.paymentPlan ?? quoteSettings(b).paymentPlan;
  // The same shares of the price before tax; the invoice adds the tax.
  const rows = paymentSchedule(q.price, plan);
  const st = rows[index];
  if (!st) throw new Error("No such payment.");
  if (st.invoiceId) {
    const [inv] = await db.select({ status: schema.invoices.status }).from(schema.invoices).where(eq(schema.invoices.id, st.invoiceId));
    if (inv && inv.status !== "void") throw new Error("That payment is already invoiced.");
  }
  const today = new Date().toISOString().slice(0, 10);
  const [inv] = await db
    .insert(schema.invoices)
    .values({
      businessId: b.id, contactId: job.contactId, jobId: job.id, number: await nextInvoiceNumber(b),
      description: `${st.label} (${st.percent}%) · quote ${q.number}`,
      ...withTax(st.amount, q.includeTax ? b : { taxRate: null, taxLabel: null }),
      status: "sent", issuedAt: today, dueAt: today, createdById: user.id,
    })
    .returning({ id: schema.invoices.id });
  await syncJobPaid(job.id);
  const stages = (plan.stages ?? []).map((x, i) => (i === index ? { ...x, invoiceId: inv.id } : x));
  await db.update(quotes).set({ paymentPlan: { ...plan, stages } }).where(eq(quotes.id, q.id));
  refresh(slug);
  revalidatePath("/");
}

/** A quote that shares its job with another accepted quote: give it a job of its own, then open it. */
export async function splitJob(slug: string, quoteId: string) {
  const { business: b } = await requireBusiness(slug, "view_financials");
  const [q] = await db.select().from(quotes).where(and(eq(quotes.id, quoteId), eq(quotes.businessId, b.id)));
  if (!q) throw new Error("Quote not found.");
  const jobId = await splitQuoteJob(b, q);
  refresh(slug);
  redirect(`/b/${slug}/jobs/${jobId}#setup`);
}

/** The job's street address and town, entered on the quote (saved to the customer). */
export async function setQuoteAddress(slug: string, quoteId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "view_financials");
  const [q] = await db.select().from(quotes).where(and(eq(quotes.id, quoteId), eq(quotes.businessId, b.id)));
  if (!q) return { error: "Quote not found." };
  const address = String(form.get("address") ?? "").trim().slice(0, 200);
  const city = String(form.get("city") ?? "").trim().slice(0, 100);
  if (address.length < 3) return { error: "Enter the street address." };
  if (city.length < 2) return { error: "Enter the town or city." };
  await db.update(contacts).set({ address, city }).where(and(eq(contacts.id, q.contactId), eq(contacts.businessId, b.id)));
  // The next step: travel measured from the address, and the price follows (drafts only; a quote that's
  // approved or out with the customer keeps its price).
  let note = "";
  // Same address as the travel already measured: nothing to look up again.
  const same = q.items.travel?.to?.trim().toLowerCase() === `${address}, ${city}`.toLowerCase() && Boolean(q.items.travel?.km);
  if (q.status === "draft" && !same) {
    const travel = await travelFor(b, q.items, `${address}, ${city}`, q.items.travel);
    if (travel) {
      const items = { ...q.items, travel };
      const t = quoteTotals(items, { marginType: q.marginType, marginValue: q.marginValue, discountType: q.discountType, discountValue: q.discountValue, includeTax: q.includeTax, taxRate: b.taxRate });
      await db.update(quotes).set({ items, cost: t.cost, listPrice: t.listPrice, price: t.price, discount: t.discount, taxAmount: t.tax, total: t.total, updatedAt: new Date() }).where(eq(quotes.id, q.id));
      note = ` Travel worked out: ${travel.km} km and about ${travel.minutes} min each way, ${travel.trips} round trip${travel.trips === 1 ? "" : "s"}.`;
    } else if (!quoteSettings(b).startAddress.trim()) note = " Set your starting location in Settings to work out the travel.";
  }
  refresh(slug);
  return { ok: `Address saved.${note}` };
}

/** An accepted quote with no job (or a cancelled one): make or bring back its job, then open it. */
export async function fixQuoteJob(slug: string, quoteId: string) {
  const { business: b } = await requireBusiness(slug, "view_financials");
  const [q] = await db.select().from(quotes).where(and(eq(quotes.id, quoteId), eq(quotes.businessId, b.id)));
  if (!q || q.status !== "accepted") throw new Error("Only an accepted quote gets a job.");
  const jobId = await repairAcceptedQuote(b, q);
  refresh(slug);
  redirect(jobId ? `/b/${slug}/jobs/${jobId}#setup` : `/b/${slug}/quotes/${quoteId}`);
}

/** Good / Better / Best: the upgrades a customer can choose on this quote. Changing them on an approved quote needs approving again. */
export async function saveQuoteOptions(slug: string, quoteId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "view_financials");
  const [q] = await db.select().from(quotes).where(and(eq(quotes.id, quoteId), eq(quotes.businessId, b.id)));
  if (!q) return { error: "Quote not found" };
  if (q.status !== "draft" && q.status !== "approved") return { error: "This quote was already sent. Copy it to a new quote to change the choices." };
  const { base, options } = cleanOptions(form);
  // A picture per choice: a photo from the request or one of its AI previews (only theirs).
  const optionMedia: Record<string, { photo?: string; visual?: string }> = {};
  if (q.leadId && options.length) {
    const [photos, visuals] = await Promise.all([
      db.select({ id: schema.leadMedia.id }).from(schema.leadMedia).where(and(eq(schema.leadMedia.leadId, q.leadId), eq(schema.leadMedia.kind, "photo"))),
      db.select({ id: schema.workVisuals.id }).from(schema.workVisuals).where(and(eq(schema.workVisuals.leadId, q.leadId), sql`${schema.workVisuals.afterMime} is not null`)),
    ]);
    const ok = { photo: new Set(photos.map((x) => x.id)), visual: new Set(visuals.map((x) => x.id)) };
    for (const k of ["-1", ...options.map((_, i) => String(i))]) {
      const [kind, id] = String(form.get(`pic${k}`) ?? "").split(":");
      if ((kind === "photo" || kind === "visual") && ok[kind].has(id)) optionMedia[k] = { [kind]: id };
    }
  }
  await db.update(quotes).set({ options: options.length ? options : null, baseOptionName: base ?? null, optionMedia: Object.keys(optionMedia).length ? optionMedia : null, status: "draft", approvedAt: null, approvedById: null, updatedAt: new Date() }).where(eq(quotes.id, q.id));
  refresh(slug);
  if (!options.length) return { ok: "Saved: no upgrades, the customer sees one price." };
  const totals = options.map((o) => `${o.name} ${moneyExact(optionTotals(q, b, o).total)}`).join(", ");
  return { ok: `Saved. The customer picks ${base || "Standard"} ${moneyExact(q.total)}, ${totals}.${q.status === "approved" ? " It needs approving again." : ""}` };
}
