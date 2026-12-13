import { checklistFor } from "./checklist";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, Quote, QuoteSettings } from "@/db/schema";
import { sendWelcome } from "./workflow";
import { notify } from "./alerts";
import { moneyExact } from "./format";
import { defaultJobName, isPlaceholderTitle, realName } from "./names";
import { DEFAULT_PAYMENT_PLAN } from "./quote-math";

/*
 * Quotes: defaults, numbering, and winning the lead when a customer accepts.
 * Pricing itself is in quote-math.ts (shared with the builder in the browser).
 */

const { quotes, leads, jobs, contacts } = schema;

const MATERIALS: [RegExp, QuoteSettings["materials"]][] = [
  [/paint|stain|coating/i, [
    { name: "Paint, premium interior", unit: "gallon", unitCost: 65 },
    { name: "Paint, exterior", unit: "gallon", unitCost: 75 },
    { name: "Primer", unit: "gallon", unitCost: 45 },
    { name: "Ceiling paint", unit: "gallon", unitCost: 50 },
    { name: "Trim enamel", unit: "quart", unitCost: 30 },
    { name: "Deck / fence stain", unit: "gallon", unitCost: 60 },
    { name: "Caulking", unit: "tube", unitCost: 9 },
    { name: "Drywall compound", unit: "bucket", unitCost: 25 },
    { name: "Tape, plastic and drop cloths", unit: "room", unitCost: 15 },
    { name: "Rollers, brushes and trays", unit: "job", unitCost: 40 },
  ]],
  [/clean|janitor|maid/i, [
    { name: "Cleaning supplies", unit: "visit", unitCost: 20 },
    { name: "Green / specialty products", unit: "visit", unitCost: 15 },
    { name: "Floor care products", unit: "visit", unitCost: 12 },
    { name: "Window cleaning supplies", unit: "visit", unitCost: 10 },
    { name: "Garbage bags and liners", unit: "box", unitCost: 18 },
    { name: "Disposal / dump fee", unit: "load", unitCost: 75 },
  ]],
  [/roof/i, [
    { name: "Architectural shingles", unit: "bundle", unitCost: 45 },
    { name: "Underlayment", unit: "roll", unitCost: 120 },
    { name: "Ice and water shield", unit: "roll", unitCost: 150 },
    { name: "Drip edge", unit: "10 ft", unitCost: 15 },
    { name: "Roofing nails", unit: "box", unitCost: 60 },
    { name: "Dumpster / disposal", unit: "load", unitCost: 450 },
  ]],
  [/.*/, [
    { name: "Lumber", unit: "piece", unitCost: 12 },
    { name: "Drywall sheet", unit: "sheet", unitCost: 18 },
    { name: "Fasteners", unit: "box", unitCost: 25 },
    { name: "Concrete mix", unit: "bag", unitCost: 9 },
    { name: "Dumpster / disposal", unit: "load", unitCost: 450 },
  ]],
];

export function quoteSettings(b: Pick<Business, "quoteSettings" | "trade">) {
  const q: QuoteSettings = b.quoteSettings ?? {};
  return {
    hourlyCost: q.hourlyCost ?? 35,
    perKm: q.perKm ?? 0.35, // wear, insurance and payments; fuel is separate
    fuelUse: q.fuelUse ?? 13, // L/100 km, a work van
    fuelPrice: q.fuelPrice ?? 1.55, // $/L
    startAddress: q.startAddress ?? "",
    startLat: q.startLat ?? null,
    startLng: q.startLng ?? null,
    paymentPlan: q.paymentPlan?.stages?.length ? q.paymentPlan : DEFAULT_PAYMENT_PLAN,
    travelMinutes: q.travelMinutes ?? 30,
    marginPercent: q.marginPercent ?? 30,
    materials: q.materials?.length ? q.materials : defaultMaterials(b.trade),
    validDays: q.validDays ?? 30,
    terms: q.terms ?? "Price includes labour, materials and clean-up. A deposit may be required to book your start date. Any changes to the scope will be quoted before the work is done.",
  };
}
export const defaultMaterials = (trade: string) => MATERIALS.find(([re]) => re.test(trade))![1]!;

export async function nextQuoteNumber(b: Business) {
  const [{ c }] = await db.select({ c: sql<number>`count(*)` }).from(quotes).where(eq(quotes.businessId, b.id));
  const prefix = b.slug.split("-").map((p) => p[0]).join("").toUpperCase().slice(0, 3);
  return `Q-${prefix}-${1001 + Number(c)}`;
}

/**
 * Win a lead: mark it Won and create its job once (with the customer-workflow welcome message).
 * A quote's price and cost become the job's contract value and estimated cost.
 */
export async function winLead(b: Business, leadId: string, opts: { userId?: string | null; managerId?: string | null; contractValue?: number; estimatedCost?: number } = {}) {
  const [lead] = await db.update(leads).set({ stage: "won", closedAt: new Date(), reopenedAt: null, ...(opts.contractValue ? { estimatedValue: opts.contractValue } : {}) }).where(and(eq(leads.id, leadId), eq(leads.businessId, b.id))).returning();
  if (!lead) return null;
  const [existing] = await db.select({ id: jobs.id, status: jobs.status, closeout: jobs.closeout }).from(jobs).where(eq(jobs.leadId, lead.id)).orderBy(desc(jobs.createdAt)).limit(1);
  if (existing) {
    // Winning it again brings back a job that was cancelled (it would otherwise stay hidden from the Jobs list).
    await db
      .update(jobs)
      .set({ ...(opts.contractValue ? { contractValue: opts.contractValue } : {}), ...(opts.estimatedCost ? { estimatedCost: opts.estimatedCost } : {}), ...(existing.status === "cancelled" ? { status: "scheduled" as const, closeout: null } : {}) })
      .where(eq(jobs.id, existing.id));
    return existing.id;
  }
  const [c] = await db.select().from(contacts).where(eq(contacts.id, lead.contactId));
  const [job] = await db
    .insert(jobs)
    .values({
      businessId: b.id,
      contactId: lead.contactId,
      leadId: lead.id,
      name: `${isPlaceholderTitle(lead.title) ? defaultJobName(b.trade) : lead.title} – ${realName(c?.lastName) || realName(c?.firstName) || c?.phone || "Customer"}`,
      contractValue: opts.contractValue ?? lead.estimatedValue,
      estimatedCost: opts.estimatedCost ?? 0,
      address: [c?.address, c?.city].filter(Boolean).join(", ") || null,
      // Whoever won it runs it until someone else is picked on the job's plan page.
      managerId: opts.managerId ?? opts.userId ?? null,
      managerIds: (opts.managerId ?? opts.userId) ? [(opts.managerId ?? opts.userId)!] : [],
    })
    .returning({ id: jobs.id });
  // Its checklist and a suggested timeline (materials, prep, travel, work days, finish).
  const [full] = await db.select().from(jobs).where(eq(jobs.id, job.id));
  await checklistFor(full).catch((e) => console.error("job checklist:", e));
  await sendWelcome(b, job.id, { userId: opts.userId ?? null }).catch((e) => console.error("welcome message:", e));
  return job.id;
}

/** The customer accepted the quote online: win the lead, create the job, tell the team. */
/** A new price for a booked job is approved by an owner, or a manager who didn't make it. */
export const canApproveRevision = (user: { id: string; role: string }, q: { revisesJob: boolean; createdById: string | null }) =>
  !q.revisesJob || user.role === "owner" || q.createdById !== user.id;

export async function acceptQuote(b: Business, q: Quote) {
  if (q.status === "accepted") return q.jobId;
  if (q.revisesJob && q.jobId) {
    // A new price for a booked job: the job's contract follows the quote the customer accepted.
    const [was] = await db.select({ contractValue: schema.jobs.contractValue, name: schema.jobs.name }).from(schema.jobs).where(eq(schema.jobs.id, q.jobId));
    await db.update(schema.jobs).set({ contractValue: q.price, estimatedCost: q.cost }).where(eq(schema.jobs.id, q.jobId));
    await db.update(quotes).set({ status: "accepted", acceptedAt: new Date(), updatedAt: new Date() }).where(eq(quotes.id, q.id));
    await db.update(quotes).set({ status: "declined", declinedAt: new Date() }).where(and(eq(quotes.jobId, q.jobId), eq(quotes.revisesJob, true), sql`${quotes.id} <> ${q.id}`, sql`${quotes.status} in ('draft','approved','sent')`));
    await notify(b, "newLead", { title: `New price accepted: ${q.number} (${moneyExact(q.total)})`, detail: `The customer accepted the updated quote for ${was?.name ?? q.title}. The contract changed from ${moneyExact(was?.contractValue ?? 0)} to ${moneyExact(q.price)}.`, path: `/b/${b.slug}/jobs/${q.jobId}` });
    return q.jobId;
  }
  // Every accepted quote has a job: from its request, or straight from the quote when it has none.
  const jobId = await jobForQuote(b, q);
  await db.update(quotes).set({ status: "accepted", acceptedAt: new Date(), jobId, updatedAt: new Date() }).where(eq(quotes.id, q.id));
  // When the customer would like the work done goes onto the job for the manager to plan around.
  if (jobId && (q.preferredStart || q.preferredFrom || q.preferredTo || q.preferredDays || q.preferredNote))
  {
    await db.update(schema.jobs).set({ preferredStart: q.preferredStart, preferredFrom: q.preferredFrom, preferredTo: q.preferredTo, preferredDays: q.preferredDays, preferredNote: q.preferredNote }).where(eq(schema.jobs.id, jobId));
    // The first plan follows what they asked for: their start date and hours, sized to the quoted hours.
    const { fitPlanToQuote } = await import("./plan-fit");
    await fitPlanToQuote(jobId, { onlyIfUnapproved: true }).catch((e) => console.error("fit plan:", e));
  }
  // Other open quotes on the same lead are no longer needed.
  if (q.leadId) await db.update(quotes).set({ status: "declined", declinedAt: new Date() }).where(and(eq(quotes.leadId, q.leadId), sql`${quotes.id} <> ${q.id}`, sql`${quotes.status} in ('draft','approved','sent')`));
  const [c] = await db.select({ first: contacts.firstName, last: contacts.lastName }).from(contacts).where(eq(contacts.id, q.contactId));
  await notify(b, "newLead", { title: `Quote accepted: ${q.number} (${moneyExact(q.total)})`, detail: `${`${c?.first ?? ""} ${c?.last ?? ""}`.trim()} accepted "${q.title}". The job has been created. Next for the manager: set the schedule and create the task list.`, path: jobId ? `/b/${b.slug}/jobs/${jobId}#setup` : `/b/${b.slug}/quotes/${q.id}` });
  return jobId;
}

/**
 * The job for an accepted quote: its request's job (made or brought back from cancelled), or a job made
 * straight from the quote when it has no request (or the request is gone).
 */
export async function jobForQuote(b: Business, q: Quote): Promise<string> {
  const viaLead = q.leadId ? await winLead(b, q.leadId, { contractValue: q.price, estimatedCost: q.cost, managerId: q.createdById }) : null;
  if (viaLead) return viaLead;
  const [c] = await db.select().from(contacts).where(eq(contacts.id, q.contactId));
  const [job] = await db
    .insert(jobs)
    .values({
      businessId: b.id,
      contactId: q.contactId,
      name: `${isPlaceholderTitle(q.title) ? defaultJobName(b.trade) : q.title} – ${realName(c?.lastName) || realName(c?.firstName) || c?.phone || "Customer"}`,
      contractValue: q.price,
      estimatedCost: q.cost,
      address: [c?.address, c?.city].filter(Boolean).join(", ") || null,
      managerId: q.createdById ?? null,
      managerIds: q.createdById ? [q.createdById] : [],
    })
    .returning({ id: jobs.id });
  const [full] = await db.select().from(jobs).where(eq(jobs.id, job.id));
  await checklistFor(full).catch((e) => console.error("job checklist:", e));
  return job.id;
}

/**
 * An accepted quote whose job is missing or cancelled (accepted before this was fixed, or the job was
 * cancelled since): make or bring back the job and link it. Returns the job id.
 */
export async function repairAcceptedQuote(b: Business, q: Quote) {
  if (q.status !== "accepted" || q.revisesJob) return q.jobId;
  const [j] = q.jobId ? await db.select({ id: jobs.id, status: jobs.status, closeout: jobs.closeout }).from(jobs).where(eq(jobs.id, q.jobId)) : [];
  if (j && (j.status !== "cancelled" || j.closeout)) return j.id; // closed out on purpose: leave it
  if (j) {
    await db.update(jobs).set({ status: "scheduled" }).where(eq(jobs.id, j.id));
    return j.id;
  }
  const jobId = await jobForQuote(b, q);
  await db.update(quotes).set({ jobId, updatedAt: new Date() }).where(eq(quotes.id, q.id));
  return jobId;
}

/** Latest quote per lead (for the Leads tab totals and the customer profile). */
export async function latestQuotes(businessId: string) {
  return db
    .selectDistinctOn([quotes.leadId], { leadId: quotes.leadId, id: quotes.id, status: quotes.status, price: quotes.price, cost: quotes.cost, total: quotes.total, number: quotes.number })
    .from(quotes)
    .where(and(eq(quotes.businessId, businessId), sql`${quotes.leadId} is not null`, sql`${quotes.status} <> 'declined'`))
    .orderBy(quotes.leadId, desc(quotes.createdAt));
}
