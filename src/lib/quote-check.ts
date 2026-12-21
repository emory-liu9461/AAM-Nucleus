import { and, eq, isNotNull } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, ChecklistItem, Job } from "@/db/schema";
import { bookedHoursByKind, jobQuote } from "./checklist";
import { ON_SITE, kindOf, quoteDays, quoteTotals } from "./quote-math";
import { jobCosting } from "./job-costing";
import { businessTz } from "./calendar";
import { moneyExact } from "./format";
import { quoteSettings } from "./quotes";
import type { Quote } from "@/db/schema";
import { onSiteDates, outsideHours, planSummary, type Prefs } from "./schedule-confirm";
import { fmtYmd } from "./calendar";
import { walkStatus } from "./job-walk";
import { canQuote, taskCount } from "./job-scope";
import { projectPlace } from "./place";

const pct = (x: number) => `${Math.round(x * 100)}%`;
// The planned margin may fall this many points under the quoted one before it's flagged.
const MARGIN_SLACK = 0.05;

/*
 * Checks that the planned timeline matches what was quoted and what the customer asked for:
 * on-site days, crew hours, start date, daily hours and which days of the week. A manager
 * looks over any differences (and ticks that they have) before approving the task list.
 */

export type QuoteCheck = { key: string; ok: boolean; label: string; detail: string; blocks?: boolean };

// Crew hours may run this far either side of the quote before they're flagged.
const HOURS_SLACK = 0.15;

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const round = (h: number) => Math.round(h * 2) / 2;
const isWeekend = (d: string) => [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay());

export function quoteChecks(a: {
  siteDates: string[];
  quotedDays: number | null;
  bookedHours: number;
  quotedHours: number;
  bookedIndirect?: number;
  quotedIndirect?: number;
  plan: { from: string | null; to: string | null; hours: string | null } | null;
  prefs: Prefs;
}): QuoteCheck[] {
  const out: QuoteCheck[] = [];
  const days = a.siteDates.length;
  if (a.quotedDays && days) {
    const diff = days - a.quotedDays;
    out.push({
      key: "days",
      ok: diff === 0,
      label: "On-site days",
      detail: diff === 0
        ? `${plural(days, "day")}, as quoted`
        : `${plural(days, "day")} planned, ${plural(a.quotedDays, "day")} quoted (${diff > 0 ? `${plural(diff, "day")} longer` : `${plural(-diff, "day")} shorter`})`,
    });
  }
  if (a.quotedHours > 0) {
    // Paid hours: on site (direct) plus prep, pickups and travel (indirect): the crew is paid for both.
    const bi = a.bookedIndirect ?? 0;
    const qi = a.quotedIndirect ?? 0;
    const booked = a.bookedHours + bi;
    const quoted = a.quotedHours + qi;
    const pct = (booked - quoted) / quoted;
    const parts = (d: number, i: number) => `${round(d + i)} h (${round(d)} direct + ${round(i)} indirect)`;
    out.push({
      key: "hours",
      ok: Math.abs(pct) <= HOURS_SLACK,
      label: "Crew hours",
      detail: `${parts(a.bookedHours, bi)} booked, ${parts(a.quotedHours, qi)} quoted${Math.abs(pct) > HOURS_SLACK ? ` (${pct > 0 ? "+" : ""}${Math.round(pct * 100)}%: ${pct > 0 ? "more paid time than the price covers" : "check the crew can finish in time"})` : ""}${bi > 0 && qi === 0 ? ". The quote has no prep or travel time: add it on the next quote" : ""}`,
    });
  }
  const first = a.siteDates[0];
  if (a.prefs.preferredStart && first)
    out.push({
      key: "start",
      ok: first === a.prefs.preferredStart,
      label: "Start date",
      detail: first === a.prefs.preferredStart
        ? `${fmtYmd(first, { weekday: "short", month: "short", day: "numeric" })}, the customer's date`
        : `Starts ${fmtYmd(first, { weekday: "short", month: "short", day: "numeric" })}; the customer asked for ${fmtYmd(a.prefs.preferredStart, { weekday: "short", month: "short", day: "numeric" })}`,
    });
  if ((a.prefs.preferredFrom || a.prefs.preferredTo) && a.plan?.hours) {
    const bad = outsideHours(a.plan, a.prefs);
    out.push({ key: "times", ok: !bad, label: "Daily hours", detail: bad ? `On site ${a.plan.hours}, outside the hours they asked for` : `On site ${a.plan.hours}, within their hours` });
  }
  if ((a.prefs.preferredDays === "weekdays" || a.prefs.preferredDays === "weekends") && days) {
    const wrong = a.siteDates.filter((d) => (a.prefs.preferredDays === "weekdays" ? isWeekend(d) : !isWeekend(d)));
    out.push({
      key: "weekdays",
      ok: !wrong.length,
      label: a.prefs.preferredDays === "weekdays" ? "Weekdays only" : "Weekends only",
      detail: wrong.length ? `Planned on ${wrong.map((d) => fmtYmd(d, { weekday: "short", month: "short", day: "numeric" })).join(", ")}` : "Every on-site day suits them",
    });
  }
  return out;
}

/** The checks for a job's current plan (loads its quote and the crew hours the plan books). */
export async function jobQuoteChecks(b: Business, job: Job, list?: ChecklistItem[]) {
  const items = list ?? (await db.select().from(schema.jobChecklistItems).where(eq(schema.jobChecklistItems.jobId, job.id)));
  const q = await jobQuote(job);
  const quotedHours = (q?.items.labour ?? []).filter((l) => ON_SITE.includes(kindOf(l))).reduce((s, l) => s + (Number(l.workers) || 1) * (Number(l.hours) || 0), 0);
  const quotedIndirect = q ? quoteTotals(q.items, { marginType: "percent", marginValue: 0, taxRate: 0 }).indirectHours : 0;
  const booked = await bookedHoursByKind(b, job.id);
  const checks = quoteChecks({
    siteDates: onSiteDates(items),
    quotedDays: q ? quoteDays(q) : null,
    bookedHours: booked.direct,
    quotedHours,
    bookedIndirect: booked.indirect,
    quotedIndirect,
    plan: planSummary(items),
    prefs: job,
  });
  const m = q ? await planMargin(b, job, q) : null;
  if (m) checks.push(m);
  return checks;
}

/**
 * What the plan will cost against the price: every crew hour it books (work, prep, travel, pickups)
 * at each person's cost per hour, plus the quote's materials and other costs (or the receipts, when
 * they're more). Flagged when the margin falls more than 5 points under the quoted one, or below zero.
 */
export async function planMargin(b: Business, job: Job, q: Quote): Promise<QuoteCheck | null> {
  const price = job.contractValue || q.price;
  if (!price || q.price <= 0) return null;
  const c = await jobCosting(job, businessTz(b));
  if (c.labourHours <= 0) return null;
  const est = c.estimate;
  const materials = Math.max(c.materials, est?.materials ?? 0);
  const other = Math.max(c.other, est?.other ?? 0);
  const cost = c.labour + materials + other;
  const margin = (price - cost) / price;
  const quoted = (q.price - q.cost) / q.price;
  const ok = margin >= 0 && margin >= quoted - MARGIN_SLACK;
  const labourNote = `labour ${moneyExact(c.labour)} for ${round(c.labourHours)} h booked${est?.labour ? ` (quoted ${moneyExact(est.labour)})` : ""}`;
  return {
    key: "margin",
    ok,
    label: "Cost and margin",
    detail: `${moneyExact(cost)} planned cost (${labourNote}, materials and other ${moneyExact(materials + other)}) on a ${moneyExact(price)} price: ${pct(margin)} margin, ${pct(quoted)} quoted${ok ? "" : margin < 0 ? ". The job loses money as planned." : ". Take hours out of the plan, or the price needs a new quote."}${c.missingRate.length ? ` No cost per hour for ${c.missingRate.join(", ")} (the quote's rate is used).` : ""}`,
  };
}

/**
 * The quote's numbers checked before it's approved and sent: the margin against the business's
 * target, the price above cost, labour priced at what the crew really costs, and a time to complete.
 */
/** `place` is the job address when the caller already worked it out (quotePlace). */
export async function quoteSendChecks(b: Business, q: Quote, place?: string | null): Promise<QuoteCheck[]> {
  const s = quoteSettings(b);
  const t = quoteTotals(q.items, { marginType: q.marginType, marginValue: q.marginValue, discountType: q.discountType, discountValue: q.discountValue, includeTax: false, taxRate: 0 });
  const out: QuoteCheck[] = [];
  const margin = t.price ? t.profit / t.price : 0;
  const target = s.marginPercent / 100;
  if (t.price <= 0 || t.profit <= 0)
    out.push({ key: "profit", ok: false, blocks: true, label: "Price above cost", detail: `The price ${moneyExact(t.price)} doesn't cover the cost ${moneyExact(t.cost)}. Raise the margin or cut the discount.` });
  else
    out.push({
      key: "margin",
      ok: margin >= target - 0.005,
      label: "Margin",
      detail: margin >= target - 0.005
        ? `${pct(margin)} (${moneyExact(t.profit)} profit), at or above your ${s.marginPercent}% target`
        : `${pct(margin)} (${moneyExact(t.profit)} profit) is under your ${s.marginPercent}% target${Number(q.discountValue) > 0 ? ", after the discount" : ""}`,
    });
  // Labour priced under what the crew really costs (Crew page) shrinks the margin once the job runs.
  const crew = await db.select({ c: schema.staffMembers.hourlyCost }).from(schema.staffMembers).where(and(eq(schema.staffMembers.businessId, b.id), eq(schema.staffMembers.active, true), isNotNull(schema.staffMembers.hourlyCost)));
  const lines = q.items.labour.filter((l) => Number(l.hours) > 0);
  if (crew.length && lines.length) {
    const avg = crew.reduce((x, r) => x + (r.c ?? 0), 0) / crew.length / 100;
    const low = lines.filter((l) => Number(l.rate) < avg - 0.005);
    out.push({
      key: "rates",
      ok: !low.length,
      label: "Labour rates",
      detail: low.length
        ? `${low.map((l) => `${l.description || "Labour"} at $${Number(l.rate).toFixed(2)}/h`).join(", ")}: under your crew's average cost of $${avg.toFixed(2)}/h`
        : `Every line at or above your crew's average cost of $${avg.toFixed(2)}/h`,
    });
  }
  if (t.onSiteHours > 0)
    out.push({
      key: "indirect",
      ok: t.indirectHours > 0,
      label: "Indirect hours",
      detail: t.indirectHours > 0
        ? `${round(t.indirectHours)} h of prep, pickups and travel on top of ${round(t.onSiteHours)} h on site`
        : "None: loading the truck, picking up materials and driving are paid time too. Add a Prep line or travel",
    });
  // A work provider's price is on the quote: their own crew does the work and their price covers it.
  const provider = q.items.other.find((o) => o.description?.startsWith("Work by "));
  if (provider) out.push({ key: "labour", ok: true, label: "Labour", detail: `${provider.description.replace(/ \(their price\)$/, "")}: their crew, in their price` });
  else if (!t.onSiteHours)
    out.push({ key: "labour", ok: false, label: "Labour", detail: "No on-site labour hours on the quote: the plan and the crew's time are worked out from them" });
  // Materials are set while quoting: the job's pick-up list (and its planned cost) starts from them.
  const mats = q.items.materials.filter((m) => m.name?.trim());
  const noPrice = mats.filter((m) => !(Number(m.qty) > 0) || !(Number(m.unitCost) > 0));
  if (provider && !mats.length) out.push({ key: "materials", ok: true, label: "Materials", detail: "In the work provider's price (none of your own on the quote)" });
  else out.push({
    key: "materials",
    ok: mats.length > 0 && noPrice.length === 0,
    label: "Materials",
    detail: !mats.length
      ? "None on the quote. Add the paint, supplies and anything to buy (with quantities and cost each): the job's pick-up list and planned cost start from them. If the job really needs none, tick that you've checked"
      : noPrice.length
        ? `${noPrice.map((m) => m.name.trim()).slice(0, 4).join(", ")}${noPrice.length > 4 ? "…" : ""}: missing a quantity or cost each`
        : `${mats.length} line${mats.length === 1 ? "" : "s"}, ${moneyExact(Math.round(t.materials))} at cost`,
  });
  // Where the work is: a quote can be started without it, but not approved or sent.
  if (place === undefined) place = await quotePlace(q);
  out.push({ key: "address", ok: Boolean(place), blocks: !place, label: "Job address", detail: place ?? "No street address and town for the job yet. Enter them at the top of this quote to approve and send it" });
  // Walking the job with the customer before quoting: measurements, access, scope agreed in person.
  const walk = await walkStatus(q.leadId, businessTz(b));
  out.push({ key: "walk", ok: walk.state === "done" || walk.state === "skipped", label: "Job walk with the customer", detail: walk.detail });
  // The job description built on the walkthrough (areas, measurements, tasks) that the quote is priced from.
  if (q.leadId) {
    const [l] = await db.select({ scope: schema.leads.scope }).from(schema.leads).where(eq(schema.leads.id, q.leadId));
    const js = l?.scope ?? null;
    const n = taskCount(js);
    out.push({
      key: "scope_built",
      ok: canQuote(js),
      label: "Job description",
      detail: js && !js.ready && canQuote(js) ? `Standard job (${js.templateName ?? "from the customer's answers"}): priced on your default rates, no walkthrough` : js?.ready ? `Ready: ${js.areas.length} area${js.areas.length === 1 ? "" : "s"}, ${n} item${n === 1 ? "" : "s"} (${js.byName})` : n ? `In progress (${js!.byName}), not marked ready for the quote` : "Not built yet: measure each area on the walkthrough, on the request page or in the Field app",
    });
  }
  const days = quoteDays(q);
  out.push({ key: "days", ok: Boolean(days), label: "Time to complete", detail: days ? `About ${days} working day${days === 1 ? "" : "s"}` : "Not set: add the labour, or type the days" });
  return out;
}

/** The job's address for a quote: the job's own (a price change), else the request's or the customer's. */
export async function quotePlace(q: Pick<Quote, "contactId" | "jobId" | "leadId">, jobAddress?: string | null): Promise<string | null> {
  if (jobAddress?.trim()) return jobAddress.trim();
  if (q.jobId && jobAddress === undefined) {
    const [j] = await db.select({ address: schema.jobs.address }).from(schema.jobs).where(eq(schema.jobs.id, q.jobId));
    if (j?.address?.trim()) return j.address.trim();
  }
  return projectPlace(q);
}
