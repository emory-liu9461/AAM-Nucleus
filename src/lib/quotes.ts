import { earnReferral, settleReward } from "./referrals";
import { checklistFor } from "./checklist";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, Quote, QuoteSettings } from "@/db/schema";
import { sendWelcome } from "./workflow";
import { projectPlace } from "./place";
import { notify } from "./alerts";
import { moneyExact } from "./format";
import { defaultJobName, isPlaceholderTitle, realName } from "./names";
import { DEFAULT_PAYMENT_PLAN, paymentSchedule } from "./quote-math";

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
    autoDeposit: q.autoDeposit ?? true,
    terms: q.terms ?? "Price includes labour, materials and clean-up. A deposit may be required to book your start date. Any changes to the scope will be quoted before the work is done.",
  };
}
export const defaultMaterials = (trade: string) => MATERIALS.find(([re]) => re.test(trade))![1]!;

export async function nextQuoteNumber(b: Business) {
  const prefix = b.slug.split("-").map((p) => p[0]).join("").toUpperCase().slice(0, 3);
  const [{ n }] = await db.select({ n: sql<number>`coalesce(max(substring(${quotes.number} from '^Q-[A-Z]*-(\\d+)$')::int), 1000)` }).from(quotes).where(eq(quotes.businessId, b.id));
  return `Q-${prefix}-${Number(n) + 1}`;
}

/**
 * Win a lead by hand (no quote): mark it Won and create its job once (with the customer-workflow
 * welcome message), priced at the request's estimated value. Accepted quotes go through jobForQuote.
 */
export async function winLead(b: Business, leadId: string, opts: { userId?: string | null } = {}) {
  const [lead] = await db.update(leads).set({ stage: "won", closedAt: new Date(), reopenedAt: null }).where(and(eq(leads.id, leadId), eq(leads.businessId, b.id))).returning();
  if (!lead) return null;
  await earnReferral(b, lead).catch((e) => console.error("referral reward:", e));
  const [existing] = await db.select({ id: jobs.id, status: jobs.status, closeout: jobs.closeout }).from(jobs).where(eq(jobs.leadId, lead.id)).orderBy(desc(jobs.createdAt)).limit(1);
  if (existing) {
    // Winning it again brings back a job that was cancelled (it would otherwise stay hidden from the Jobs list).
    if (existing.status === "cancelled") await db.update(jobs).set({ status: "scheduled", closeout: null }).where(eq(jobs.id, existing.id));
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
      contractValue: lead.estimatedValue,
      estimatedCost: 0,
      address: [c?.address, c?.city].filter(Boolean).join(", ") || null,
      // Whoever won it runs it until someone else is picked on the job's plan page.
      managerId: opts.userId ?? null,
      managerIds: opts.userId ? [opts.userId] : [],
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
  await settleReward(q, true); // a referral discount on it is used now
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
    await db.update(schema.jobs).set({ preferredStart: q.preferredStart, preferredFrom: q.preferredFrom, preferredTo: q.preferredTo, preferredDays: q.preferredDays, preferredNote: q.preferredNote }).where(eq(schema.jobs.id, jobId));
  // Ready to schedule in one look: the usual crew booked, the plan fitted to the quote (their dates and
  // hours when given), and the deposit invoiced. The manager checks it and presses Approve and send.
  const ready: string[] = [];
  if (jobId) {
    if (await bookUsualCrew(b, jobId)) ready.push("the usual crew booked");
    const { fitPlanToQuote } = await import("./plan-fit");
    const fit = await fitPlanToQuote(jobId, { onlyIfUnapproved: true }).catch((e) => { console.error("fit plan:", e); return { error: String(e) }; });
    if (!("error" in fit)) ready.push(`the plan fitted to the quote (${fit.days} day${fit.days === 1 ? "" : "s"})`);
    const accepted = { ...q, status: "accepted" as const, jobId };
    const stages = paymentSchedule(q.price, q.paymentPlan ?? quoteSettings(b).paymentPlan);
    if (stages.length > 1 && quoteSettings(b).autoDeposit !== false) {
      const { invoiceQuoteStage } = await import("./quote-deposit");
      const inv = await invoiceQuoteStage(b, accepted, 0, null).catch((e) => ({ error: String(e) }));
      if ("invoice" in inv && inv.invoice) ready.push(`the ${stages[0].label.toLowerCase()} invoiced (${moneyExact(inv.invoice.amount)})`);
    }
  }
  // Other open quotes on the same lead are no longer needed.
  if (q.leadId) await db.update(quotes).set({ status: "declined", declinedAt: new Date() }).where(and(eq(quotes.leadId, q.leadId), sql`${quotes.id} <> ${q.id}`, sql`${quotes.status} in ('draft','approved','sent')`));
  const [c] = await db.select({ first: contacts.firstName, last: contacts.lastName }).from(contacts).where(eq(contacts.id, q.contactId));
  await notify(b, "newLead", { title: `Quote accepted: ${q.number} (${moneyExact(q.total)})`, detail: `${`${c?.first ?? ""} ${c?.last ?? ""}`.trim()} accepted "${q.title}". The job is ready${ready.length ? ` with ${ready.join(", ")}` : ""}. Check the plan and press Approve and send.`, path: jobId ? `/b/${b.slug}/go/job/${jobId}` : `/b/${b.slug}/quotes/${q.id}` });
  return jobId;
}

/**
 * The job for an accepted quote: its request's job (made or brought back from cancelled), or a job made
 * straight from the quote when it has no request (or the request is gone).
 */
export async function jobForQuote(b: Business, q: Quote, opts: { separate?: boolean } = {}): Promise<string> {
  // Every accepted quote is its own job. The one exception: a job made by winning the request by hand,
  // before any quote was accepted for it, is taken over by the first quote accepted on that request.
  if (q.leadId) {
    const [won] = await db.update(leads).set({ stage: "won", closedAt: new Date(), reopenedAt: null }).where(and(eq(leads.id, q.leadId), eq(leads.businessId, b.id))).returning();
    // A referred request became a job: the customer who referred it earns their discount.
    if (won) await earnReferral(b, won).catch((e) => console.error("referral reward:", e));
    const [unquoted] = opts.separate ? [] : await db
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.leadId, q.leadId), eq(jobs.businessId, b.id), sql`${jobs.status} in ('scheduled','in_progress')`, sql`not exists (select 1 from quotes x where x.job_id = ${jobs.id} and x.id <> ${q.id} and x.status = 'accepted')`))
      .orderBy(desc(jobs.createdAt))
      .limit(1);
    if (unquoted) {
      await db.update(jobs).set({ contractValue: q.price, estimatedCost: q.cost }).where(eq(jobs.id, unquoted.id));
      return unquoted.id;
    }
  }
  const [c] = await db.select().from(contacts).where(eq(contacts.id, q.contactId));
  const [job] = await db
    .insert(jobs)
    .values({
      businessId: b.id,
      contactId: q.contactId,
      leadId: q.leadId,
      name: `${isPlaceholderTitle(q.title) ? defaultJobName(b.trade) : q.title} – ${realName(c?.lastName) || realName(c?.firstName) || c?.phone || "Customer"}`,
      contractValue: q.price,
      estimatedCost: q.cost,
      address: (await projectPlace(q)) ?? ([c?.address, c?.city].filter(Boolean).join(", ") || null),
      managerId: q.createdById ?? null,
      managerIds: q.createdById ? [q.createdById] : [],
    })
    .returning({ id: jobs.id });
  const [full] = await db.select().from(jobs).where(eq(jobs.id, job.id));
  await checklistFor(full).catch((e) => console.error("job checklist:", e));
  await sendWelcome(b, job.id, { userId: q.createdById ?? null }).catch((e) => console.error("welcome message:", e));
  return job.id;
}

/** A new price for an existing job is numbered after the job with a letter: J-APC-1001-A, -B, … */
export async function revisionNumber(b: Business, job: { id: string; number: string | null }) {
  if (!job.number) return nextQuoteNumber(b);
  const [{ c }] = await db.select({ c: sql<number>`count(*)` }).from(quotes).where(and(eq(quotes.jobId, job.id), eq(quotes.revisesJob, true)));
  let n = Number(c);
  const letters = (i: number): string => (i < 26 ? "" : letters(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));
  // Skip any letter already used (a deleted revision leaves a gap).
  for (;;) {
    const num = `${job.number}-${letters(n)}`;
    const [taken] = await db.select({ id: quotes.id }).from(quotes).where(and(eq(quotes.businessId, b.id), eq(quotes.number, num))).limit(1);
    if (!taken) return num;
    n++;
  }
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

/** The job each quote went to (its own link, else its request's job), with the job number and status. */
export async function jobsForQuotes(b: Business, qs: Quote[]) {
  const out = new Map<string, { id: string; number: string | null; name: string; status: string }>();
  const ids = [...new Set(qs.map((q) => q.jobId).filter(Boolean))] as string[];
  const leadIds = [...new Set(qs.filter((q) => !q.jobId && q.leadId && q.status === "accepted").map((q) => q.leadId!))];
  if (!ids.length && !leadIds.length) return out;
  const cols = { id: jobs.id, number: jobs.number, name: jobs.name, status: jobs.status, leadId: jobs.leadId, createdAt: jobs.createdAt };
  const rows = await db.select(cols).from(jobs).where(and(eq(jobs.businessId, b.id), or(ids.length ? inArray(jobs.id, ids) : sql`false`, leadIds.length ? inArray(jobs.leadId, leadIds) : sql`false`)!)).orderBy(desc(jobs.createdAt));
  for (const q of qs) {
    const j = q.jobId ? rows.find((r) => r.id === q.jobId) : q.status === "accepted" && q.leadId ? rows.find((r) => r.leadId === q.leadId) : undefined;
    if (j) out.set(q.id, { id: j.id, number: j.number, name: j.name, status: j.status });
  }
  return out;
}

/**
 * Two accepted quotes on one request share one job (the second one updated it). When the second is separate
 * work, give it its own job and put the first quote's price back on the shared one.
 */
export async function splitQuoteJob(b: Business, q: Quote) {
  if (q.status !== "accepted" || q.revisesJob || !q.jobId) throw new Error("Only an accepted quote with a job can be split off.");
  const [other] = await db.select().from(quotes).where(and(eq(quotes.businessId, b.id), eq(quotes.jobId, q.jobId), eq(quotes.status, "accepted"), eq(quotes.revisesJob, false), sql`${quotes.id} <> ${q.id}`)).orderBy(desc(quotes.acceptedAt)).limit(1);
  if (!other) throw new Error("This quote already has its own job.");
  const shared = q.jobId;
  const jobId = await jobForQuote(b, q, { separate: true });
  await db.update(quotes).set({ jobId, updatedAt: new Date() }).where(eq(quotes.id, q.id));
  await db.update(jobs).set({ contractValue: other.price, estimatedCost: other.cost }).where(eq(jobs.id, shared));
  return jobId;
}

/** Latest quote per lead (for the Leads tab totals and the customer profile). */
export async function latestQuotes(businessId: string) {
  return db
    .selectDistinctOn([quotes.leadId], { leadId: quotes.leadId, id: quotes.id, status: quotes.status, price: quotes.price, cost: quotes.cost, total: quotes.total, number: quotes.number, auto: quotes.autoDraftedAt })
    .from(quotes)
    .where(and(eq(quotes.businessId, businessId), sql`${quotes.leadId} is not null`, sql`${quotes.status} <> 'declined'`))
    .orderBy(quotes.leadId, desc(quotes.createdAt));
}

/**
 * Book the crew this business usually sends (the most common crew on its last 10 jobs) on a new job
 * that has none yet. Changed on the job page like any other booking.
 */
export async function bookUsualCrew(b: Business, jobId: string) {
  const [job] = await db.select({ crewIds: jobs.crewIds }).from(jobs).where(eq(jobs.id, jobId));
  if (!job || job.crewIds.length) return false;
  const recent = await db.select({ crewIds: jobs.crewIds }).from(jobs).where(and(eq(jobs.businessId, b.id), sql`${jobs.id} <> ${jobId}`, sql`cardinality(${jobs.crewIds}) > 0`)).orderBy(desc(jobs.createdAt)).limit(10);
  if (!recent.length) return false;
  const count = new Map<string, number>();
  for (const r of recent) { const k = [...r.crewIds].sort().join(","); count.set(k, (count.get(k) ?? 0) + 1); }
  const usual = [...count.entries()].sort((a, z) => z[1] - a[1])[0][0].split(",");
  const st = schema.staffMembers;
  const active = await db.select({ id: st.id }).from(st).where(and(eq(st.businessId, b.id), inArray(st.id, usual), eq(st.active, true)));
  if (!active.length) return false;
  await db.update(jobs).set({ crewIds: active.map((s) => s.id) }).where(eq(jobs.id, jobId));
  return true;
}
