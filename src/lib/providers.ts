import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, ProviderJob, WorkProvider } from "@/db/schema";
import { jobPayment } from "./job-paid";
import { sendBusinessSms } from "./sms";
import { sendBusinessEmail } from "./email";
import { toE164 } from "./twilio";
import { moneyExact } from "./format";

/*
 * Work providers (subcontractors). The flow:
 *   1. On a quote, ask a provider for a price: they get a private link (/w/<token>) by text and email.
 *   2. They enter one price, what it covers and the days it takes.
 *   3. "Use their price" puts it into our quote as a cost line; our margin goes on top as usual.
 *   4. The customer accepts our quote: the provider is told the job is theirs. On the same link they
 *      set the dates, list their own crew, tick off tasks, send updates and mark the work finished.
 *   5. The customer pays us (the job's invoices). We pay the provider and record each payout here;
 *      payouts count as the job's costs.
 */

const { providerJobs, providerPayouts, workProviders } = schema;

export const PAYOUT_METHODS: [string, string][] = [
  ["etransfer", "e-Transfer"],
  ["bank", "Bank transfer"],
  ["cheque", "Cheque"],
  ["cash", "Cash"],
  ["other", "Other"],
];
export const payoutMethod = (m: string) => PAYOUT_METHODS.find(([k]) => k === m)?.[1] ?? m;

export const STATUS_TEXT: Record<string, string> = {
  requested: "Asked for a price",
  quoted: "Price received",
  awarded: "Doing the job",
  done: "Work finished",
  cancelled: "Cancelled",
};

export const providerName = (p: Pick<WorkProvider, "company" | "contactName">) => p.company || p.contactName || "Work provider";

/** The provider's private page. */
export const providerLink = (base: string, token: string) => `${base.replace(/\/$/, "")}/w/${token}`;

/** Text and email the provider. Returns where it went, or why it couldn't go. */
export async function messageProvider(b: Business, p: WorkProvider, subject: string, body: string) {
  const sent: string[] = [];
  const errors: string[] = [];
  const phone = p.phone ? toE164(p.phone) : null;
  if (phone) {
    const r = await sendBusinessSms(b, phone, body, { author: "system" });
    if ("error" in r && r.error) errors.push(r.error);
    else sent.push("text");
  }
  if (p.email) {
    const r = await sendBusinessEmail(b, p.email, subject, body, { author: "system" });
    if ("error" in r && r.error) errors.push(r.error);
    else sent.push("email");
  }
  if (!phone && !p.email) errors.push(`${providerName(p)} has no phone or email on file.`);
  return { sent, errors };
}

/** The live provider request on a quote (not cancelled), with the provider. */
export async function quoteProvider(quoteId: string) {
  const [row] = await db
    .select({ pj: providerJobs, p: workProviders })
    .from(providerJobs)
    .innerJoin(workProviders, eq(workProviders.id, providerJobs.providerId))
    .where(and(eq(providerJobs.quoteId, quoteId), sql`${providerJobs.status} <> 'cancelled'`))
    .orderBy(desc(providerJobs.createdAt))
    .limit(1);
  return row ?? null;
}

/** The provider running a job (not cancelled), with the provider. */
export async function jobProvider(jobId: string) {
  const [row] = await db
    .select({ pj: providerJobs, p: workProviders })
    .from(providerJobs)
    .innerJoin(workProviders, eq(workProviders.id, providerJobs.providerId))
    .where(and(eq(providerJobs.jobId, jobId), sql`${providerJobs.status} <> 'cancelled'`))
    .orderBy(desc(providerJobs.createdAt))
    .limit(1);
  return row ?? null;
}

/** Jobs that have a provider, for lists: job id → provider name. */
export async function providersForJobs(jobIds: string[]) {
  if (!jobIds.length) return new Map<string, string>();
  const rows = await db
    .select({ jobId: providerJobs.jobId, company: workProviders.company, contactName: workProviders.contactName })
    .from(providerJobs)
    .innerJoin(workProviders, eq(workProviders.id, providerJobs.providerId))
    .where(and(inArray(providerJobs.jobId, jobIds), sql`${providerJobs.status} <> 'cancelled'`));
  return new Map(rows.map((r) => [r.jobId!, providerName(r)]));
}

/**
 * The money on a provider's job, in cents: their price, what the customer has paid us, what we've
 * paid them and what's still owed to them.
 */
export async function providerMoney(pj: Pick<ProviderJob, "id" | "price" | "jobId">) {
  const payouts = await db.select().from(providerPayouts).where(eq(providerPayouts.providerJobId, pj.id)).orderBy(providerPayouts.paidOn, providerPayouts.createdAt);
  const paidOut = payouts.reduce((s, x) => s + x.amount, 0);
  const [job] = pj.jobId ? await db.select({ id: schema.jobs.id, contractValue: schema.jobs.contractValue }).from(schema.jobs).where(eq(schema.jobs.id, pj.jobId)) : [];
  const customer = job ? await jobPayment(job) : null;
  const price = pj.price ?? 0;
  return {
    payouts,
    price,
    paidOut,
    owed: Math.max(0, price - paidOut),
    customerPaid: customer?.paid ?? 0,
    customerBilled: customer?.billed ?? 0,
    customerFully: customer?.fully ?? false,
  };
}

/**
 * A third-party login made on the Team page: in each business they can use, they're a work provider
 * (found by email, or added with their name as the company) and their crew card is that provider's.
 */
export async function linkProviderLogin(u: { name: string; email: string }, businessIds: string[]) {
  const email = u.email.trim().toLowerCase();
  for (const businessId of businessIds) {
    let [p] = await db.select({ id: workProviders.id }).from(workProviders).where(and(eq(workProviders.businessId, businessId), sql`lower(trim(${workProviders.email})) = ${email}`)).limit(1);
    if (!p) [p] = await db.insert(workProviders).values({ businessId, company: u.name, email }).returning({ id: workProviders.id });
    await db
      .update(schema.staffMembers)
      .set({ providerId: p.id })
      .where(and(eq(schema.staffMembers.businessId, businessId), sql`lower(trim(${schema.staffMembers.email})) = ${email}`));
  }
}

/** The provider's crew card in a business (their company's login), if they have field app access. */
export async function providerCard(businessId: string, providerId: string) {
  const [row] = await db
    .select({ id: schema.staffMembers.id, email: schema.staffMembers.email })
    .from(schema.staffMembers)
    .where(and(eq(schema.staffMembers.businessId, businessId), eq(schema.staffMembers.providerId, providerId), eq(schema.staffMembers.active, true)))
    .limit(1);
  return row ?? null;
}

/** The provider's login (an active crew account with their email), if they have one. */
export async function providerLogin(p: Pick<WorkProvider, "email">) {
  if (!p.email) return null;
  const [u] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(and(sql`lower(${schema.users.email}) = ${p.email.trim().toLowerCase()}`, eq(schema.users.active, true)))
    .limit(1);
  return u ?? null;
}

/**
 * Put a provider on a job the way crew are put on one: their crew card joins the job's crew (so it's
 * ticked on every task and the job shows in their field app), and their login runs the job with the
 * office (they plan it and book their own people from the field app).
 */
export async function seatProviderOnJob(b: Pick<Business, "id">, p: WorkProvider, jobId: string) {
  const card = await providerCard(b.id, p.id);
  const login = await providerLogin(p);
  if (!card && !login) return false;
  const [job] = await db.select({ crewIds: schema.jobs.crewIds, managerIds: schema.jobs.managerIds, managerId: schema.jobs.managerId }).from(schema.jobs).where(eq(schema.jobs.id, jobId));
  if (!job) return false;
  const crewIds = card && !job.crewIds.includes(card.id) ? [...job.crewIds, card.id] : job.crewIds;
  const managerIds = login && !job.managerIds.includes(login.id) ? [...job.managerIds, login.id] : job.managerIds;
  await db.update(schema.jobs).set({ crewIds, managerIds, managerId: job.managerId ?? managerIds[0] ?? null }).where(eq(schema.jobs.id, jobId));
  return true;
}

/**
 * Crew picked on a job that include a provider's card: the provider has the job (for their price and
 * payouts) even when it didn't come from a price request. Their price is then entered on the job.
 */
export async function providersFromCrew(b: Business, jobId: string, crewIds: string[]) {
  if (!crewIds.length) return;
  const cards = await db
    .select({ providerId: schema.staffMembers.providerId })
    .from(schema.staffMembers)
    .where(and(inArray(schema.staffMembers.id, crewIds), sql`${schema.staffMembers.providerId} is not null`));
  for (const { providerId } of cards) {
    const [has] = await db.select({ id: providerJobs.id }).from(providerJobs).where(and(eq(providerJobs.jobId, jobId), eq(providerJobs.providerId, providerId!), sql`${providerJobs.status} <> 'cancelled'`)).limit(1);
    if (has) continue;
    await db.insert(providerJobs).values({ businessId: b.id, providerId: providerId!, jobId, status: "awarded" });
    const [p] = await db.select().from(workProviders).where(eq(workProviders.id, providerId!));
    if (p) await seatProviderOnJob(b, p, jobId);
  }
}

/**
 * The customer accepted our quote: the provider whose price is in it gets the job. Links their
 * request to the job and tells them. Never throws (the acceptance must go through).
 */
export async function awardProvider(b: Business, quoteId: string, jobId: string, base: string) {
  try {
    const [row] = await db
      .select({ pj: providerJobs, p: workProviders })
      .from(providerJobs)
      .innerJoin(workProviders, eq(workProviders.id, providerJobs.providerId))
      .where(and(eq(providerJobs.quoteId, quoteId), eq(providerJobs.status, "quoted"), sql`${providerJobs.usedAt} is not null`))
      .limit(1);
    if (!row) return;
    await db.update(providerJobs).set({ status: "awarded", jobId }).where(eq(providerJobs.id, row.pj.id));
    // With field app access they're on the job like crew, and run its plan.
    const seated = await seatProviderOnJob(b, row.p, jobId);
    const link = seated
      ? ` It's in your field app (${base}/field): plan the days, book your people and tick off tasks there. Your price and payments: ${providerLink(base, row.pj.token)}`
      : base ? ` Set your dates and crew here: ${providerLink(base, row.pj.token)}` : "";
    await messageProvider(b, row.p, `The job is yours: ${b.name}`, `Good news ${row.p.contactName?.split(" ")[0] || providerName(row.p)}: the customer accepted, so the job is yours at your price of ${moneyExact(row.pj.price ?? 0)}.${link}`);
  } catch (e) {
    console.error("award provider:", e);
  }
}
