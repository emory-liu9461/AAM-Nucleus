import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, ChecklistItem, Job } from "@/db/schema";
import { bookedCrewHours, jobQuote } from "./checklist";
import { ON_SITE, kindOf, quoteDays } from "./quote-math";
import { onSiteDates, outsideHours, planSummary, type Prefs } from "./schedule-confirm";
import { fmtYmd } from "./calendar";

/*
 * Checks that the planned timeline matches what was quoted and what the customer asked for:
 * on-site days, crew hours, start date, daily hours and which days of the week. A manager
 * looks over any differences (and ticks that they have) before approving the task list.
 */

export type QuoteCheck = { key: "days" | "hours" | "start" | "times" | "weekdays"; ok: boolean; label: string; detail: string };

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
    const pct = (a.bookedHours - a.quotedHours) / a.quotedHours;
    out.push({
      key: "hours",
      ok: Math.abs(pct) <= HOURS_SLACK,
      label: "Crew hours",
      detail: `${round(a.bookedHours)} h booked, ${round(a.quotedHours)} h quoted${Math.abs(pct) > HOURS_SLACK ? ` (${pct > 0 ? "+" : ""}${Math.round(pct * 100)}%: ${pct > 0 ? "more labour than the price covers" : "check the crew can finish in time"})` : ""}`,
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
  return quoteChecks({
    siteDates: onSiteDates(items),
    quotedDays: q ? quoteDays(q) : null,
    bookedHours: await bookedCrewHours(b, job.id),
    quotedHours,
    plan: planSummary(items),
    prefs: job,
  });
}
