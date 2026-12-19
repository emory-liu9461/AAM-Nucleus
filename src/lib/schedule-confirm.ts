import { itemKind, withTravel } from "./checklist-bookings";
import type { ChecklistItem, Job } from "@/db/schema";
import { fmtYmd } from "@/lib/calendar";
import { HALF_HOURS, hm12 } from "@/lib/checklist";

/*
 * Scheduling with the customer: they say when they'd like to start and the hours that suit them
 * (when they accept the quote), the manager plans the job around that, and the planned schedule
 * goes back to the customer to confirm. Until they confirm, the job is still being planned.
 */

export type Prefs = Pick<Job, "preferredStart" | "preferredFrom" | "preferredTo" | "preferredDays" | "preferredNote">;

export const DAY_CHOICES = [["weekdays", "Weekdays (Mon–Fri)"], ["any", "Any day"], ["weekends", "Weekends only"]] as const;
export const PREF_HOURS = HALF_HOURS.filter((t) => t >= "06:00" && t <= "21:00");

const hm = (v: FormDataEntryValue | null) => (PREF_HOURS.includes(String(v ?? "")) ? String(v) : null);

/** The preferences from a form (the customer's quote page, or the office typing in what they were told). */
export function prefsFrom(form: FormData): Prefs | { error: string } {
  const start = String(form.get("preferredStart") ?? "");
  const preferredStart = /^\d{4}-\d{2}-\d{2}$/.test(start) ? start : null;
  const preferredFrom = hm(form.get("preferredFrom"));
  const preferredTo = hm(form.get("preferredTo"));
  if (preferredFrom && preferredTo && preferredTo <= preferredFrom) return { error: "The finish time is before the start time." };
  const d = String(form.get("preferredDays") ?? "");
  const preferredDays = (DAY_CHOICES.some(([k]) => k === d) ? d : null) as Prefs["preferredDays"];
  const preferredNote = String(form.get("preferredNote") ?? "").trim().slice(0, 500) || null;
  return { preferredStart, preferredFrom, preferredTo, preferredDays, preferredNote };
}

export const hasPrefs = (p: Prefs) => Boolean(p.preferredStart || p.preferredFrom || p.preferredTo || p.preferredDays || p.preferredNote);

/** "Start Mon, Jan 5 · weekdays · 8:00 AM – 4:00 PM" */
export function prefsText(p: Prefs) {
  const parts = [
    p.preferredStart && `Start ${fmtYmd(p.preferredStart, { weekday: "short", month: "short", day: "numeric" })}`,
    p.preferredDays && DAY_CHOICES.find(([k]) => k === p.preferredDays)![1].toLowerCase(),
    (p.preferredFrom || p.preferredTo) && `${p.preferredFrom ? hm12(p.preferredFrom) : "any time"} – ${p.preferredTo ? hm12(p.preferredTo) : "any time"}`,
  ].filter(Boolean);
  return parts.join(" · ");
}

/** The planned schedule from the task list: dates, number of days and the daily hours. */
// Prep, loading, travel and material pickups happen before the crew arrives: not the customer's hours.
const offSite = (i: Pick<ChecklistItem, "label" | "section">) => itemKind(i) !== "job_work";

/** The dates the crew is on site in the plan, in order (material pickups and other off-site work not counted). */
export function onSiteDates(list: Pick<ChecklistItem, "position" | "startDate" | "dueDate" | "section" | "label">[]) {
  const days = new Set<string>();
  for (const i of list.filter((x) => x.position >= 0 && x.startDate && !offSite(x))) {
    let d = i.startDate!;
    const end = i.dueDate ?? d;
    for (let k = 0; k < 60 && d <= end; k++) { days.add(d); d = new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10); }
  }
  return [...days].sort();
}

/** Days the crew is on site in the plan. */
export const onSiteDays = (list: Parameters<typeof onSiteDates>[0]) => onSiteDates(list).length;

export function planSummary(list: Pick<ChecklistItem, "position" | "startDate" | "dueDate" | "startTime" | "endTime" | "section" | "label">[]) {
  const dated = list.filter((i) => i.position >= 0 && i.startDate);
  if (!dated.length) return null;
  const days = new Set<string>();
  for (const i of dated) {
    let d = i.startDate!;
    const end = i.dueDate ?? d;
    for (let k = 0; k < 60 && d <= end; k++) { days.add(d); d = new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10); }
  }
  const sorted = [...days].sort();
  // Daily hours on site: the prep and travel before arriving don't count.
  const onSite = dated.filter((i) => !offSite(i));
  // When the crew shows up: on a day with a travel row (or "Prep and travel"), nothing starts before they arrive
  // (rows placed before the drive are done at the shop, whatever their section).
  const arrive = new Map<string, string>();
  for (const i of dated) if ((itemKind(i) === "travel" || withTravel(i)) && i.endTime && i.startDate) {
    const cur = arrive.get(i.startDate);
    if (!cur || i.endTime < cur) arrive.set(i.startDate, i.endTime);
  }
  const startOf = (i: (typeof onSite)[number]) => {
    const a = i.startDate ? arrive.get(i.startDate) : undefined;
    if (!i.startTime) return null;
    // The work itself always counts as planned (work booked before the drive shows up as early, not hidden).
    if (!a || i.section === "Scope") return i.startTime;
    // Ends before they arrive: not on site. Starts before: counts from the arrival.
    if (i.endTime && i.endTime <= a) return null;
    return i.startTime < a ? a : i.startTime;
  };
  const from = onSite.map(startOf).filter((t): t is string => Boolean(t)).sort()[0] ?? null;
  const to = onSite.map((i) => i.endTime).filter((t): t is string => Boolean(t)).sort().reverse()[0] ?? null;
  const day = (d: string) => fmtYmd(d, { weekday: "short", month: "short", day: "numeric" });
  const dates = sorted.length === 1 ? day(sorted[0]) : `${day(sorted[0])} – ${day(sorted[sorted.length - 1])}`;
  const hours = from && to ? `${hm12(from)} – ${hm12(to)}` : null;
  return { from, to, first: sorted[0], last: sorted[sorted.length - 1], days: sorted.length, dates, hours, text: `${dates} (${sorted.length} day${sorted.length === 1 ? "" : "s"})${hours ? `, ${hours}` : ""}` };
}

/** What the job's status reads as: a "scheduled" job isn't scheduled until the customer confirms. */
export function shownStatus(job: Pick<Job, "status" | "scheduleSentAt" | "scheduleConfirmedAt" | "scheduleReply">) {
  if (job.status !== "scheduled" || job.scheduleConfirmedAt) return job.status;
  return job.scheduleReply ? "change_requested" : job.scheduleSentAt ? "awaiting_customer" : "planning";
}

/** The plan's on-site hours run outside what the customer asked for. */
export function outsideHours(plan: { from: string | null; to: string | null } | null, p: Prefs) {
  if (!plan) return false;
  return Boolean((p.preferredFrom && plan.from && plan.from < p.preferredFrom) || (p.preferredTo && plan.to && plan.to > p.preferredTo));
}
