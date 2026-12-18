"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { randomBytes } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { hashPassword } from "@/lib/password";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import type { Business, ProviderCrew, QuoteItems } from "@/db/schema";
import { requireBusiness } from "@/lib/session";
import { appBase } from "@/lib/twilio";
import { moneyExact, dollarsToCents } from "@/lib/format";
import { notify } from "@/lib/alerts";
import { allow } from "@/lib/rate-limit";
import { quoteTotals } from "@/lib/quote-math";
import { businessTz, localDay } from "@/lib/calendar";
import { syncActualCost } from "@/lib/job-costing";
import { messageProvider, providerLink, providerName, PAYOUT_METHODS } from "@/lib/providers";

const { workProviders, providerJobs, providerPayouts, quotes, jobs, jobCosts, jobChecklistItems, jobUpdates, businesses, users, userBusinesses, staffMembers } = schema;

const str = (f: FormData, k: string, max = 1000) => {
  const v = f.get(k);
  return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
};
const refresh = (slug: string) => revalidatePath(`/b/${slug}`, "layout");
const base = async () => appBase(await headers());
const PROVIDER_LINE = "Work by ";

/* ---------- the provider list (Staff page) ---------- */

export async function saveProvider(slug: string, id: string | null, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_staff");
  const company = str(form, "company", 120);
  if (!company) return { error: "Enter the company (or the person's name if they work alone)." };
  const email = str(form, "email", 200)?.toLowerCase() ?? null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "That email address doesn't look right." };
  const phone = str(form, "phone", 40);
  if (!phone && !email) return { error: "Add a mobile phone or an email: that's how they get their link." };
  const values = { company, contactName: str(form, "contactName", 120), trade: str(form, "trade", 80), phone, email, notes: str(form, "notes") };
  if (id) {
    const [row] = await db.update(workProviders).set({ ...values, active: form.get("active") === "on" }).where(and(eq(workProviders.id, id), eq(workProviders.businessId, b.id))).returning({ id: workProviders.id });
    if (!row) return { error: "Not found." };
  } else await db.insert(workProviders).values({ ...values, businessId: b.id });
  refresh(slug);
  return { ok: id ? "Saved." : `${company} added.` };
}

/* ---------- asking for a price (quote page) ---------- */

async function ownQuote(b: Business, quoteId: string) {
  const [q] = await db.select().from(quotes).where(and(eq(quotes.id, quoteId), eq(quotes.businessId, b.id)));
  return q;
}

/** Ask a provider to price the work on a quote. Replaces any earlier request on it that wasn't used. */
export async function requestProviderPrice(slug: string, quoteId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user } = await requireBusiness(slug, "view_financials");
  const q = await ownQuote(b, quoteId);
  if (!q) return { error: "Quote not found." };
  if (!["draft", "approved"].includes(q.status)) return { error: "This quote has gone to the customer. Make a new quote to change who does the work." };
  const [p] = await db.select().from(workProviders).where(and(eq(workProviders.id, String(form.get("providerId") ?? "")), eq(workProviders.businessId, b.id), eq(workProviders.active, true)));
  if (!p) return { error: "Pick a work provider (add them on the Staff page first)." };
  const request = str(form, "request", 5000) ?? q.scope;
  if (!request) return { error: "Say what you want them to price." };
  await db.update(providerJobs).set({ status: "cancelled" }).where(and(eq(providerJobs.quoteId, q.id), inArray(providerJobs.status, ["requested", "quoted"])));
  const [pj] = await db.insert(providerJobs).values({ businessId: b.id, providerId: p.id, quoteId: q.id, request, createdById: user.id }).returning();
  const link = providerLink(await base(), pj.token);
  const r = await messageProvider(b, p, `Price request from ${b.name}: ${q.title}`, `Hi ${p.contactName?.split(" ")[0] || providerName(p)}, ${b.name} would like your price for a job: ${q.title}. See the details and send your price here: ${link}`);
  refresh(slug);
  if (!r.sent.length) return { error: `Saved, but it couldn't be sent: ${r.errors.join(" ")} Copy the link and send it yourself.` };
  return { ok: `Sent to ${providerName(p)} by ${r.sent.join(" and ")}.${r.errors.length ? ` (${r.errors.join(" ")})` : ""}` };
}

export async function cancelProviderRequest(slug: string, pjId: string) {
  const { business: b } = await requireBusiness(slug, "view_financials");
  await db.update(providerJobs).set({ status: "cancelled" }).where(and(eq(providerJobs.id, pjId), eq(providerJobs.businessId, b.id), inArray(providerJobs.status, ["requested", "quoted"])));
  refresh(slug);
}

/**
 * Put the provider's price into the quote: their work replaces our labour and travel, as one cost
 * line; materials and other costs stay, and our margin goes on top. The quote goes back to draft.
 */
export async function useProviderPrice(slug: string, quoteId: string) {
  const { business: b } = await requireBusiness(slug, "view_financials");
  const q = await ownQuote(b, quoteId);
  if (!q || !["draft", "approved"].includes(q.status)) return;
  const [row] = await db.select({ pj: providerJobs, p: workProviders }).from(providerJobs).innerJoin(workProviders, eq(workProviders.id, providerJobs.providerId)).where(and(eq(providerJobs.quoteId, q.id), eq(providerJobs.status, "quoted")));
  if (!row || row.pj.price == null) return;
  const items: QuoteItems = {
    labour: [],
    materials: q.items.materials,
    other: [{ description: `${PROVIDER_LINE}${providerName(row.p)} (their price)`, amount: row.pj.price / 100 }, ...q.items.other.filter((o) => !o.description?.startsWith(PROVIDER_LINE))],
    travel: null,
  };
  const t = quoteTotals(items, { marginType: q.marginType, marginValue: q.marginValue, discountType: q.discountType, discountValue: q.discountValue, includeTax: q.includeTax, taxRate: b.taxRate });
  await db
    .update(quotes)
    .set({
      items, cost: t.cost, listPrice: t.listPrice, price: t.price, discount: t.discount, taxAmount: t.tax, total: t.total,
      estimatedDays: row.pj.days ?? q.estimatedDays, scope: q.scope?.trim() ? q.scope : row.pj.included,
      status: "draft", approvedAt: null, approvedById: null, updatedAt: new Date(),
    })
    .where(eq(quotes.id, q.id));
  await db.update(providerJobs).set({ usedAt: new Date() }).where(eq(providerJobs.id, row.pj.id));
  refresh(slug);
}

export async function resendProviderLink(slug: string, pjId: string, _: FormState, _form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "view_financials");
  const [row] = await db.select({ pj: providerJobs, p: workProviders }).from(providerJobs).innerJoin(workProviders, eq(workProviders.id, providerJobs.providerId)).where(and(eq(providerJobs.id, pjId), eq(providerJobs.businessId, b.id)));
  if (!row) return { error: "Not found." };
  const link = providerLink(await base(), row.pj.token);
  const r = await messageProvider(b, row.p, `Your job with ${b.name}`, `Hi ${row.p.contactName?.split(" ")[0] || providerName(row.p)}, here's your link for the job with ${b.name}: ${link}`);
  return r.sent.length ? { ok: `Sent by ${r.sent.join(" and ")}.` } : { error: r.errors.join(" ") };
}

/* ---------- paying the provider (job page) ---------- */

export async function recordPayout(slug: string, pjId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b, user } = await requireBusiness(slug, "manage_invoices");
  const [row] = await db.select({ pj: providerJobs, p: workProviders }).from(providerJobs).innerJoin(workProviders, eq(workProviders.id, providerJobs.providerId)).where(and(eq(providerJobs.id, pjId), eq(providerJobs.businessId, b.id)));
  if (!row?.pj.jobId) return { error: "Not found." };
  const amount = dollarsToCents(form.get("amount"));
  if (!amount || amount <= 0) return { error: "Enter the amount you paid." };
  const paidOn = /^\d{4}-\d{2}-\d{2}$/.test(String(form.get("paidOn"))) ? String(form.get("paidOn")) : localDay(new Date(), businessTz(b));
  const method = PAYOUT_METHODS.some(([k]) => k === form.get("method")) ? String(form.get("method")) : "other";
  const reference = str(form, "reference", 200);
  // Each payout is also a cost on the job, so job costing and the margin include it.
  const [cost] = await db.insert(jobCosts).values({ businessId: b.id, jobId: row.pj.jobId, kind: "provider", vendor: providerName(row.p), amount, spentOn: paidOn, note: `Paid to ${providerName(row.p)}${reference ? ` (${reference})` : ""}`, createdById: user.id }).returning({ id: jobCosts.id });
  await db.insert(providerPayouts).values({ businessId: b.id, providerJobId: row.pj.id, amount, paidOn, method, reference, costId: cost.id, createdById: user.id });
  const [job] = await db.select().from(jobs).where(eq(jobs.id, row.pj.jobId));
  if (job) await syncActualCost(job, businessTz(b));
  refresh(slug);
  return { ok: `Recorded ${moneyExact(amount)} paid to ${providerName(row.p)}.` };
}

export async function removePayout(slug: string, payoutId: string) {
  const { business: b } = await requireBusiness(slug, "manage_invoices");
  const [x] = await db.delete(providerPayouts).where(and(eq(providerPayouts.id, payoutId), eq(providerPayouts.businessId, b.id))).returning();
  if (!x) return;
  if (x.costId) await db.delete(jobCosts).where(eq(jobCosts.id, x.costId));
  const [pj] = await db.select({ jobId: providerJobs.jobId }).from(providerJobs).where(eq(providerJobs.id, x.providerJobId));
  const [job] = pj?.jobId ? await db.select().from(jobs).where(eq(jobs.id, pj.jobId)) : [];
  if (job) await syncActualCost(job, businessTz(b));
  refresh(slug);
}

/* ---------- the provider's own page (/w/<token>, no login) ---------- */

async function byToken(token: string) {
  if (!/^[a-f0-9]{32}$/.test(token)) return null;
  // Limits how fast one link can be used, so a leaked link can't be hammered.
  if (!(await allow(`provider:${token}`, 60, 60))) return null;
  const [row] = await db
    .select({ pj: providerJobs, p: workProviders, b: businesses })
    .from(providerJobs)
    .innerJoin(workProviders, eq(workProviders.id, providerJobs.providerId))
    .innerJoin(businesses, eq(businesses.id, providerJobs.businessId))
    .where(eq(providerJobs.token, token));
  if (!row || row.pj.status === "cancelled" || !row.p.active) return null;
  return row;
}
const refreshToken = (token: string, slug: string) => {
  revalidatePath(`/w/${token}`);
  refresh(slug);
};

/** Their one price for the work. They can change it until it's been put into our quote. */
export async function providerSubmitPrice(token: string, _: FormState, form: FormData): Promise<FormState> {
  const row = await byToken(token);
  if (!row) return { error: "This link isn't active any more." };
  const { pj, p, b } = row;
  if (pj.usedAt || !["requested", "quoted"].includes(pj.status)) return { error: `Your price is already with the customer. To change it, contact ${b.name}${b.phone ? ` at ${b.phone}` : ""}.` };
  const price = dollarsToCents(form.get("price"));
  if (!price || price <= 0) return { error: "Enter your price." };
  const included = str(form, "included", 5000);
  if (!included) return { error: "Say what your price includes." };
  const days = Math.round(Number(form.get("days")));
  await db.update(providerJobs).set({ status: "quoted", price, included, days: days >= 1 && days <= 365 ? days : null, quotedAt: new Date() }).where(eq(providerJobs.id, pj.id));
  const [q] = pj.quoteId ? await db.select({ id: quotes.id, number: quotes.number, title: quotes.title }).from(quotes).where(eq(quotes.id, pj.quoteId)) : [];
  await notify(b, "newLead", { title: `Price from ${providerName(p)}: ${moneyExact(price)}${q ? ` for ${q.number}` : ""}`, detail: `${providerName(p)} priced "${q?.title ?? "the job"}" at ${moneyExact(price)}${days >= 1 ? `, ${days} working day${days === 1 ? "" : "s"}` : ""}. Open the quote to use their price.`, path: q ? `/b/${b.slug}/quotes/${q.id}` : undefined });
  refreshToken(token, b.slug);
  return { ok: "Thanks, your price was sent." };
}

/** Once the job is theirs: when they'll do it. Sets the job's dates (the customer sees them). */
export async function providerSaveDates(token: string, _: FormState, form: FormData): Promise<FormState> {
  const row = await byToken(token);
  if (!row?.pj.jobId || row.pj.status === "requested" || row.pj.status === "quoted") return { error: "This link isn't active any more." };
  const start = String(form.get("startDate") ?? "");
  const end = String(form.get("endDate") ?? "") || start;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return { error: "Pick the start and end dates." };
  if (end < start) return { error: "The end date is before the start date." };
  await db.update(jobs).set({ startDate: start, endDate: end, datesSet: true }).where(eq(jobs.id, row.pj.jobId));
  await db.insert(jobUpdates).values({ businessId: row.b.id, jobId: row.pj.jobId, kind: "note", note: `${providerName(row.p)} set the dates: ${start}${end !== start ? ` to ${end}` : ""}.` });
  await notify(row.b, "booking", { title: `${providerName(row.p)} set their dates: ${start}${end !== start ? ` to ${end}` : ""}`, path: `/b/${row.b.slug}/jobs/${row.pj.jobId}` });
  refreshToken(token, row.b.slug);
  return { ok: "Dates saved. We'll confirm them with the customer." };
}

/** Their own crew on the job (names and phones, one per line). */
export async function providerSaveCrew(token: string, _: FormState, form: FormData): Promise<FormState> {
  const row = await byToken(token);
  if (!row?.pj.jobId || !["awarded", "done"].includes(row.pj.status)) return { error: "This link isn't active any more." };
  const crew: ProviderCrew = String(form.get("crew") ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 30)
    .map((l) => {
      const m = l.match(/^(.*?)[\s,;:–-]*(\+?[\d\s().-]{7,})$/);
      return m ? { name: m[1].trim().slice(0, 100) || m[2].trim(), phone: m[2].trim().slice(0, 40) } : { name: l.slice(0, 100) };
    });
  await db.update(providerJobs).set({ crew }).where(eq(providerJobs.id, row.pj.id));
  refreshToken(token, row.b.slug);
  return { ok: crew.length ? `Saved ${crew.length} ${crew.length === 1 ? "person" : "people"}.` : "Crew cleared." };
}

/** Tick a task done (or not done) on the job's task list. */
export async function providerTickItem(token: string, itemId: string) {
  const row = await byToken(token);
  if (!row?.pj.jobId || row.pj.status !== "awarded") return;
  const [i] = await db.select({ doneAt: jobChecklistItems.doneAt }).from(jobChecklistItems).where(and(eq(jobChecklistItems.id, itemId), eq(jobChecklistItems.jobId, row.pj.jobId)));
  if (!i) return;
  await db.update(jobChecklistItems).set({ doneAt: i.doneAt ? null : new Date(), doneById: null, note: i.doneAt ? null : `Done by ${providerName(row.p)}` }).where(eq(jobChecklistItems.id, itemId));
  refreshToken(token, row.b.slug);
}

/** A message to the office about the job (progress, a question, a problem). */
export async function providerSendUpdate(token: string, _: FormState, form: FormData): Promise<FormState> {
  const row = await byToken(token);
  if (!row?.pj.jobId || !["awarded", "done"].includes(row.pj.status)) return { error: "This link isn't active any more." };
  const note = str(form, "note", 2000);
  if (!note) return { error: "Write your update." };
  await db.insert(jobUpdates).values({ businessId: row.b.id, jobId: row.pj.jobId, kind: "note", note: `From ${providerName(row.p)}: ${note}` });
  await notify(row.b, "needsReply", { title: `Update from ${providerName(row.p)}`, detail: note, path: `/b/${row.b.slug}/jobs/${row.pj.jobId}` });
  refreshToken(token, row.b.slug);
  return { ok: "Sent to the office." };
}

/** The work is finished: the office checks it and completes the job with the customer. */
export async function providerFinished(token: string) {
  const row = await byToken(token);
  if (!row?.pj.jobId || row.pj.status !== "awarded") return;
  await db.update(providerJobs).set({ status: "done", doneAt: new Date() }).where(eq(providerJobs.id, row.pj.id));
  await db.insert(jobUpdates).values({ businessId: row.b.id, jobId: row.pj.jobId, kind: "note", note: `${providerName(row.p)} marked the work finished.` });
  await notify(row.b, "booking", { title: `${providerName(row.p)} finished the work`, detail: "Check the work, then complete the job with the customer.", path: `/b/${row.b.slug}/jobs/${row.pj.jobId}` });
  refreshToken(token, row.b.slug);
}

/** The office reopens a job the provider marked finished (something still to do). */
export async function reopenProviderJob(slug: string, pjId: string) {
  const { business: b } = await requireBusiness(slug, "view_financials");
  await db.update(providerJobs).set({ status: "awarded", doneAt: null }).where(and(eq(providerJobs.id, pjId), eq(providerJobs.businessId, b.id), eq(providerJobs.status, "done")));
  refresh(slug);
}


/* ---------- field app access ---------- */

/**
 * Give a provider a third-party login (field app, like a crew member): a crew card on the Staff page (tagged with their
 * company) that can be put on jobs and tasks, and the field app for the jobs they're on. Their
 * sign-in details go to them by text and email.
 */
export async function giveProviderFieldAccess(slug: string, providerId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_team");
  const [p] = await db.select().from(workProviders).where(and(eq(workProviders.id, providerId), eq(workProviders.businessId, b.id)));
  if (!p) return { error: "Not found." };
  if (!p.email) return { error: "Add their email first: it's their sign-in." };
  const email = p.email.trim().toLowerCase();
  const name = p.contactName?.trim() ? `${p.contactName.trim()} (${p.company})` : p.company;
  const [existing] = await db.select().from(users).where(sql`lower(${users.email}) = ${email}`);
  let password: string | null = null;
  if (existing) {
    if (existing.role !== "crew" && existing.role !== "provider") return { error: `${email} already signs in to Nucleus as ${existing.role}. Use a different email for the provider.` };
    const has = await db.select({ id: userBusinesses.businessId }).from(userBusinesses).where(eq(userBusinesses.userId, existing.id));
    if (!has.some((r) => r.id === b.id)) await db.insert(userBusinesses).values({ userId: existing.id, businessId: b.id });
    if (!existing.active) await db.update(users).set({ active: true }).where(eq(users.id, existing.id));
    // "Send new sign-in details" on a provider who already has access: a fresh temporary password.
    const theirs = await db.select({ id: staffMembers.id }).from(staffMembers).where(and(eq(staffMembers.providerId, p.id), sql`lower(trim(${staffMembers.email})) = ${email}`)).limit(1);
    if (form.get("reset") === "1" && theirs.length) {
      password = randomBytes(9).toString("base64url");
      await db.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, existing.id));
    }
  } else {
    password = randomBytes(9).toString("base64url");
    const [u] = await db.insert(users).values({ name, email, role: "provider", passwordHash: await hashPassword(password), canSendQuotes: false }).returning();
    await db.insert(userBusinesses).values({ userId: u.id, businessId: b.id });
  }
  // Their crew card: the one with their email in this business (made or reused), tagged with the company.
  const [card] = await db.select({ id: staffMembers.id }).from(staffMembers).where(and(eq(staffMembers.businessId, b.id), sql`lower(trim(${staffMembers.email})) = ${email}`)).limit(1);
  const values = { name, email, phone: p.phone, title: `Work provider${p.trade ? ` · ${p.trade}` : ""}`, providerId: p.id, active: true };
  if (card) await db.update(staffMembers).set(values).where(eq(staffMembers.id, card.id));
  else await db.insert(staffMembers).values({ ...values, businessId: b.id, color: "#7c3aed" });
  const signIn = `${await base()}/login`;
  const r = await messageProvider(b, p, `Your ${b.name} field app sign-in`, password
    ? `Hi ${p.contactName?.split(" ")[0] || p.company}, ${b.name} added you to its field app, where you'll see the jobs you're on, plan them and tick off tasks. Sign in at ${signIn} with ${email} and the temporary password ${password} (change it under Account once you're in).`
    : `Hi ${p.contactName?.split(" ")[0] || p.company}, ${b.name} added you to its field app. Sign in at ${signIn} with ${email} (your usual password) to see the jobs you're on.`);
  refresh(slug);
  const where = r.sent.length ? ` Sign-in details sent by ${r.sent.join(" and ")}.` : "";
  return { ok: password ? `Field app access given.${where} Temporary password: ${password}` : `Field app access given.${where}` };
}

/** A provider put on a job as crew (no price request): enter what you agreed to pay them. */
export async function setProviderPrice(slug: string, pjId: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "view_financials");
  const price = dollarsToCents(form.get("price"));
  if (!price || price <= 0) return { error: "Enter their price." };
  const [row] = await db.update(providerJobs).set({ price }).where(and(eq(providerJobs.id, pjId), eq(providerJobs.businessId, b.id))).returning({ id: providerJobs.id });
  if (!row) return { error: "Not found." };
  refresh(slug);
  return { ok: `Their price is ${moneyExact(price)}.` };
}
