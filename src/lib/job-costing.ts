import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { materialsPlan } from "./materials";
import type { Job } from "@/db/schema";
import { occurrences } from "./calendar";
import { jobQuote } from "./checklist";
import { quoteTotals } from "./quote-math";

/*
 * Job costing: what the job really costs against the quote.
 *   materials = receipts and invoices the crew photographed (kind "material")
 *   labour    = every crew hour booked on the job (work, prep, travel, pickups) × that person's cost per hour
 *               (Crew page), or the quote's labour rate when a person has none
 *   other     = other expenses entered on the job
 * The quote's estimate counts its travel time as labour and its vehicle cost as other.
 * All amounts are cents.
 */

const { jobCosts, scheduleEvents: events, eventStaff, staffMembers } = schema;

export type Costing = Awaited<ReturnType<typeof jobCosting>>;

export async function jobCosting(job: Pick<Job, "id" | "leadId" | "contractValue" | "estimatedCost" | "materialsListed">, tz: string) {
  const q = await jobQuote(job);
  const est = q ? quoteTotals(q.items, { marginType: "percent", marginValue: 0, taxRate: 0 }) : null;
  // The quote's cost per crew hour: its labour dollars over its labour hours.
  const quoteRate = est && est.hours > 0 && est.labour > 0 ? Math.round(est.labour / est.hours) : null;

  const costs = await db.select().from(jobCosts).where(eq(jobCosts.jobId, job.id)).orderBy(jobCosts.createdAt);
  const materials = costs.filter((c) => c.kind === "material").reduce((s, c) => s + c.amount, 0);
  const other = costs.filter((c) => c.kind !== "material").reduce((s, c) => s + c.amount, 0);

  const rows = await db
    .select({ staffId: eventStaff.staffId, e: events })
    .from(eventStaff)
    .innerJoin(events, eq(events.id, eventStaff.eventId))
    .where(and(eq(events.jobId, job.id), inArray(events.type, ["job_work", "prep", "travel", "materials"])));
  const hoursBy = new Map<string, { done: number; booked: number }>();
  const now = Date.now();
  for (const r of rows)
    for (const o of occurrences(r.e, tz)) {
      const h = (o.end.getTime() - o.start.getTime()) / 36e5;
      const cur = hoursBy.get(r.staffId) ?? { done: 0, booked: 0 };
      cur.booked += h;
      if (o.end.getTime() <= now) cur.done += h;
      hoursBy.set(r.staffId, cur);
    }
  const people = hoursBy.size ? await db.select({ id: staffMembers.id, name: staffMembers.name, hourlyCost: staffMembers.hourlyCost }).from(staffMembers).where(inArray(staffMembers.id, [...hoursBy.keys()])) : [];
  const perPerson = people
    .map((p) => {
      const h = hoursBy.get(p.id)!;
      const rate = p.hourlyCost ?? quoteRate;
      return { id: p.id, name: p.name, hours: h.booked, done: h.done, rate, ownRate: p.hourlyCost != null, cost: Math.round(h.booked * (rate ?? 0)) };
    })
    .sort((a, b) => b.hours - a.hours);
  const labourHours = perPerson.reduce((s, p) => s + p.hours, 0);
  const labour = perPerson.reduce((s, p) => s + p.cost, 0);
  const total = materials + labour + other;
  // The quote's travel: crew time counts as labour, the vehicle as other.
  // After the quote, the pick-up list is the materials plan (changes to it change the planned cost).
  const plan = job.materialsListed ? await materialsPlan(job.id) : null;
  // Only once every line has a price (older lists, or lines added without one, keep the quote's figure).
  const planMaterials = plan && plan.lines > 0 && plan.unpriced === 0 ? plan.cost : null;
  const estimate = est
    ? { materials: planMaterials ?? est.materials, quotedMaterials: est.materials, labour: est.labour + est.travelTime, other: est.other + est.vehicle, hours: est.hours + est.travelHours, total: est.cost - est.materials + (planMaterials ?? est.materials) }
    : job.estimatedCost ? { materials: planMaterials ?? 0, quotedMaterials: 0, labour: 0, other: 0, hours: 0, total: job.estimatedCost } : null;
  const price = job.contractValue;
  return {
    costs,
    materials,
    other,
    labour,
    labourHours,
    perPerson,
    missingRate: perPerson.filter((p) => p.rate == null).map((p) => p.name),
    total,
    estimate,
    price,
    profit: price ? price - total : null,
    margin: price ? (price - total) / price : null,
    tracked: costs.length > 0 || labourHours > 0,
  };
}

/** Keep jobs.actual_cost (used by the jobs list and dashboards) equal to the tracked costs, once there are any. */
export async function syncActualCost(job: Pick<Job, "id" | "leadId" | "contractValue" | "estimatedCost" | "actualCost" | "materialsListed">, tz: string) {
  const c = await jobCosting(job, tz);
  if (c.tracked && c.total !== job.actualCost) await db.update(schema.jobs).set({ actualCost: c.total }).where(eq(schema.jobs.id, job.id));
  return c;
}
