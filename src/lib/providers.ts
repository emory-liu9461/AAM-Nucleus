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
    const link = base ? ` Set your dates and crew here: ${providerLink(base, row.pj.token)}` : "";
    await messageProvider(b, row.p, `The job is yours: ${b.name}`, `Good news ${row.p.contactName?.split(" ")[0] || providerName(row.p)}: the customer accepted, so the job is yours at your price of ${moneyExact(row.pj.price ?? 0)}.${link}`);
  } catch (e) {
    console.error("award provider:", e);
  }
}
