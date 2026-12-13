import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { addDays, businessTz, localDay, occurrences } from "./calendar";
import { db, schema } from "@/db";
import { syncChecklistBookings } from "./checklist-bookings";
import type { Business, ChecklistItem, ChecklistTemplate, Job } from "@/db/schema";
import { ON_SITE, kindOf } from "./quote-math";

/*
 * Crew checklists. Every job gets one when it's first opened: the business's template (or the
 * default for its trade), plus the exact scope from the accepted quote and any approved change
 * orders, so the crew works on "the north wall of the living room", not "painting".
 * The checklist is the crew's instructions: each item has when (date and time) and who. The office or
 * the job's manager edits it; the crew ticks items off in the Field app.
 */

const { jobChecklistItems: items } = schema;

export const SECTIONS = ["Materials", "Prep", "Scope", "Finish"] as const;
/** Older plans used Set-up and Protection; both are Prep now. */
export const normSection = (s: string) => (s === "Set-up" || s === "Protection" ? "Prep" : (SECTIONS as readonly string[]).includes(s) ? s : "Scope");

/** Section colours, the same in the checklist and on the Gantt chart. */
export const SECTION_COLORS: Record<string, string> = {
  Materials: "bg-amber-500",
  Prep: "bg-sky-500",
  Scope: "bg-accent",
  Finish: "bg-emerald-500",
};

// Short titles; the how-to goes in the notes (the crew sees both).
const PAINTING: ChecklistTemplate = [
  { section: "Prep", label: "Confirm the scope", detail: "With the customer: exactly which walls, ceilings and trim are being painted" },
  { section: "Prep", label: "Move furniture", detail: "To the middle of the room or out; take down art, curtains and wall plates" },
  { section: "Prep", label: "Lay tarps", detail: "Drop cloths over every floor in the work area, edges taped down, no gaps or trip hazards" },
  { section: "Prep", label: "Cover furniture", detail: "Furniture and fixtures covered with plastic" },
  { section: "Prep", label: "Mask edges", detail: "Trim, windows, outlets and edges masked with tape" },
  { section: "Materials", label: "Check the paint", detail: "Every can against the spec before opening: brand, colour name and code, sheen. Colour and sheen: (fill in, e.g. Benjamin Moore Hale Navy HC-154, eggshell)" },
  { section: "Materials", label: "Box the paint", detail: "Mix cans of the same colour together so the colour is even" },
  { section: "Scope", label: "Patch and sand", detail: "Fill holes and cracks, sand, clean, spot-prime patches" },
  { section: "Scope", label: "Paint ceilings", detail: "Cut in the edges, then roll. Colour and sheen: (fill in)" },
  { section: "Scope", label: "Walls: first coat", detail: "Cut in at ceiling, corners and trim, then roll" },
  { section: "Scope", label: "Walls: second coat", detail: "Once the first is dry; check coverage" },
  { section: "Scope", label: "Paint trim and doors", detail: "Light sand, then paint trim, doors and baseboards" },
  { section: "Finish", label: "Touch up", detail: "Pull tape, touch up, check every wall in good light (no holidays, drips or lap marks)" },
  { section: "Finish", label: "Put things back", detail: "Wall plates, hardware, art and furniture" },
  { section: "Finish", label: "Clean up", detail: "Tarps and plastic removed, no paint on floors, brushes cleaned off-site" },
  { section: "Finish", label: "After photos" },
  { section: "Finish", label: "Final walkthrough", detail: "Walk the customer through the finished work; leave leftover paint labelled" },
];

const CLEANING: ChecklistTemplate = [
  { section: "Prep", label: "Confirm the areas", detail: "Rooms and areas included and any special requests, with the customer" },
  { section: "Prep", label: "Note fragile items", detail: "Anything fragile, valuable or off-limits, before starting" },
  { section: "Prep", label: "Check products", detail: "Right products for each surface (stone, wood, stainless); test in a hidden spot first" },
  { section: "Scope", label: "Kitchen", detail: "Counters, sink, appliance fronts, stovetop, cabinet fronts, floor" },
  { section: "Scope", label: "Bathrooms", detail: "Toilet, tub/shower, sink, mirrors, floor" },
  { section: "Scope", label: "Living areas and bedrooms", detail: "Dust, vacuum, mop, make beds if asked" },
  { section: "Finish", label: "Final check", detail: "Walk every room against this list; empty bins" },
  { section: "Finish", label: "After photos" },
  { section: "Finish", label: "Lock up", detail: "Lights off, doors locked, alarm set as instructed" },
];

const GENERAL: ChecklistTemplate = [
  { section: "Prep", label: "Confirm the scope", detail: "Walk the job with the customer and confirm the exact scope" },
  { section: "Prep", label: "Safety check", detail: "PPE, ladders checked, power or water off where needed" },
  { section: "Prep", label: "Protect the area", detail: "Floors and furniture in the work area protected (tarps, runners, plastic)" },
  { section: "Materials", label: "Check materials", detail: "Materials on site match the spec (model, size, colour, finish)" },
  { section: "Finish", label: "Check the work", detail: "Against the scope and the customer's photos or drawings" },
  { section: "Finish", label: "Clean up", detail: "Debris removed, area swept or vacuumed" },
  { section: "Finish", label: "After photos" },
  { section: "Finish", label: "Final walkthrough", detail: "Walk the customer through the finished work" },
];

/** The checklist a new job starts with: the business's own, or the default for its trade. */
export function templateFor(b: Pick<Business, "trade" | "checklistTemplate">): ChecklistTemplate {
  if (b.checklistTemplate?.length) return b.checklistTemplate.map((i) => ({ ...i, section: normSection(i.section) }));
  if (/paint/i.test(b.trade)) return PAINTING;
  if (/clean|maid|janitor/i.test(b.trade)) return CLEANING;
  return GENERAL;
}

/**
 * A broad category rather than a task the crew can tick off ("Labour", "Work", "Painting"…): quote
 * lines like these are left off the checklist, which lists the specific jobs to do.
 */
export const BROAD_TASK = /^(general\s+|on[- ]site\s+)?(labou?r|work|crew( time)?|hours?|time|install(ation)?|services?|painting|cleaning|job|misc(ellaneous)?)(\s+(cost|costs|charge|charges|hours?|time|rate))?[.:]?$/i;
export const isBroadTask = (label: string) => BROAD_TASK.test(label.trim());

/**
 * A first scope of work for a quote that has none yet: its specific labour lines, else the scope steps
 * of the business's checklist (its own, or the default for its trade). One "- " line each, for the
 * office to check and edit before the quote goes out.
 */
export function suggestedScope(b: Pick<Business, "trade" | "checklistTemplate">, items: { labour?: { description?: string | null; kind?: string | null }[] } | null) {
  const own = (items?.labour ?? []).filter((l) => ON_SITE.includes(kindOf(l as never))).map((l) => l.description?.trim() ?? "").filter((d) => d && !isBroadTask(d));
  const lines = own.length ? own : templateFor(b).filter((t) => t.section === "Scope").map((t) => t.label);
  return [...new Set(lines)].map((l) => `- ${l}`).join("\n");
}

/** Scope lines from the job's accepted quote and approved change orders. */
async function scopeLines(job: Pick<Job, "id" | "leadId">) {
  const [q] = await db
    .select()
    .from(schema.quotes)
    .where(and(job.leadId ? sql`(${schema.quotes.jobId} = ${job.id} or (${schema.quotes.jobId} is null and ${schema.quotes.leadId} = ${job.leadId}))` : eq(schema.quotes.jobId, job.id), inArray(schema.quotes.status, ["accepted", "sent", "approved"])))
    // The job's own quote first: a request can have several jobs, each from its own quote.
    .orderBy(sql`case when ${schema.quotes.jobId} = ${job.id} then 0 when ${schema.quotes.jobId} is null then 1 else 2 end`, sql`case ${schema.quotes.status} when 'accepted' then 0 else 1 end`, desc(schema.quotes.createdAt))
    .limit(1);
  const lines: { label: string; detail?: string }[] = [];
  for (const l of (q?.scope ?? "").split(/\r?\n/)) {
    const t = l.replace(/^\s*([-*•·]|\d+[.)])\s*/, "").trim();
    if (t && !isBroadTask(t)) lines.push({ label: t.slice(0, 300) });
  }
  if (!lines.length) for (const l of (q?.items.labour ?? []).filter((x) => ON_SITE.includes(kindOf(x)))) if (l.description?.trim() && !isBroadTask(l.description)) lines.push({ label: l.description.trim().slice(0, 300) });
  for (const co of await db.select().from(schema.changeOrders).where(and(eq(schema.changeOrders.jobId, job.id), eq(schema.changeOrders.status, "accepted"))))
    lines.push({ label: `Change order ${co.number}: ${co.title}`, detail: co.description ?? undefined });
  return lines;
}

/* ---------- suggested timeline ---------- */

/** The day a job's plan counts from: its start date, or (not booked yet) the next weekday. */
export function planStart(job: Pick<Job, "startDate">, today: string) {
  if (job.startDate) return job.startDate;
  let d = addDays(today, 1);
  while ([0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay())) d = addDays(d, 1);
  return d;
}

/** Dates for "day 1" (the first day), "day 0" (the day before), and so on. */
export const dayToDate = (start: string, day: number) => addDays(start, day - 1);

/**
 * A first timeline for a new job, from its quote: pick up materials the day before, prep and
 * travel on day 1, the work over as many days as the quoted labour takes, then finish.
 */
/** How many days the job is booked for (start to end date, inclusive), when it has both. */
export function jobSpan(job: Pick<Job, "startDate" | "endDate">) {
  if (!job.startDate || !job.endDate || job.endDate < job.startDate) return null;
  return Math.min(60, Math.round((Date.parse(job.endDate) - Date.parse(job.startDate)) / 864e5) + 1);
}

/** The job's quote (accepted first, else the latest). */
export async function jobQuote(job: Pick<Job, "id" | "leadId">) {
  const [q] = await db
    .select()
    .from(schema.quotes)
    .where(job.leadId ? sql`(${schema.quotes.jobId} = ${job.id} or (${schema.quotes.jobId} is null and ${schema.quotes.leadId} = ${job.leadId}))` : eq(schema.quotes.jobId, job.id))
    // The job's own quote first: a request can have several jobs, each from its own quote.
    .orderBy(sql`case when ${schema.quotes.jobId} = ${job.id} then 0 when ${schema.quotes.jobId} is null then 1 else 2 end`, sql`case ${schema.quotes.status} when 'accepted' then 0 else 1 end`, desc(schema.quotes.createdAt))
    .limit(1);
  return q;
}

/** Crew hours (person-hours) and crew size on the job's quote. */
export async function quoteLabour(job: Pick<Job, "id" | "leadId">) {
  // On-site work only: prep at the shop, pickups and travel are booked around it.
  const labour = ((await jobQuote(job))?.items.labour ?? []).filter((l) => ON_SITE.includes(kindOf(l)));
  return {
    personHours: labour.reduce((s, l) => s + (Number(l.workers) || 1) * (Number(l.hours) || 0), 0),
    crew: Math.max(1, ...labour.map((l) => Number(l.workers) || 1)),
  };
}

/** Crew hours the job needs: set on the plan, else the quote's labour (null when neither). */
export async function workHoursNeeded(job: Pick<Job, "id" | "leadId" | "workHours">) {
  if (job.workHours != null && Number(job.workHours) > 0) return { hours: Number(job.workHours), fromQuote: false };
  const { personHours } = await quoteLabour(job);
  return personHours > 0 ? { hours: Math.round(personHours * 2) / 2, fromQuote: true } : null;
}

export async function suggestedTimeline(job: Pick<Job, "id" | "leadId" | "name"> & Partial<Pick<Job, "startDate" | "endDate" | "workHours">>) {
  const q = await jobQuote(job);
  const labour = (q?.items.labour ?? []).filter((l) => ON_SITE.includes(kindOf(l)));
  const quoted = labour.reduce((s, l) => s + (Number(l.workers) || 1) * (Number(l.hours) || 0), 0);
  const personHours = job.workHours != null && Number(job.workHours) > 0 ? Number(job.workHours) : quoted;
  const crew = Math.max(1, ...labour.map((l) => Number(l.workers) || 1));
  // The days the quote told the customer win over the labour maths, unless the plan set its own hours.
  const told = !(job.workHours != null && Number(job.workHours) > 0) && q?.estimatedDays ? q.estimatedDays : null;
  const estimate = told ? Math.min(30, told) : personHours ? Math.min(30, Math.max(1, Math.ceil(personHours / (crew * 8)))) : 1;
  // The job's booked dates win; the quote's labour is only the estimate for a job not booked yet.
  const days = jobSpan({ startDate: job.startDate ?? null, endDate: job.endDate ?? null }) ?? estimate;
  const mats = (q?.items.materials ?? []).filter((m) => m.name).slice(0, 10).map((m) => `${m.qty ? `${m.qty} ${m.unit ?? ""} ` : ""}${m.name}`.replace(/\s+/g, " ").trim());
  const what = job.name.split(" – ")[0];
  const rows: (ChecklistTemplate[number] & Slot)[] = [
    { section: "Materials", label: "Pick up materials", detail: mats.length ? mats.join(", ") : undefined, startDay: 0, endDay: 0, startTime: "15:00", endTime: "16:00" },
    { section: "Prep", label: "Load the truck", detail: "Materials, tools, drop cloths", startDay: 1, endDay: 1, startTime: "07:30", endTime: "08:00" },
    { section: "Prep", label: "Travel to site", detail: "Drive to the job and unload", startDay: 1, endDay: 1, startTime: "08:00", endTime: "08:30" },
    {
      section: "Scope",
      label: `Work: ${what}`,
      detail: personHours ? `${Math.round(personHours * 2) / 2} crew hours of work: about ${estimate} day${estimate === 1 ? "" : "s"} for a crew of ${crew}` : undefined,
      ...slotFor("Scope", days),
    },
    { section: "Finish", label: "Final walkthrough", detail: "Touch-ups, clean up and walk the customer through the work", ...slotFor("Finish", days) },
  ];
  return rows;
}

export type Slot = { startDay: number; endDay: number; startTime: string | null; endTime: string | null };

/** Where a checklist item goes on a job of `days` working days, by its section (a suggestion; the office changes it). */
export function slotFor(section: string, days: number): Slot {
  switch (section) {
    case "Prep": return { startDay: 1, endDay: 1, startTime: "08:30", endTime: "10:00" };
    case "Materials": return { startDay: 1, endDay: 1, startTime: "10:00", endTime: "10:30" };
    case "Scope": return { startDay: 1, endDay: days, startTime: "10:30", endTime: "16:00" };
    case "Finish": return { startDay: days, endDay: days, startTime: "15:00", endTime: "16:30" };
    default: return { startDay: 1, endDay: days, startTime: null, endTime: null };
  }
}

/** Working days on a job's plan: the last planned day, else 1. */
const planDays = (list: Pick<ChecklistItem, "startDay" | "endDay">[]) => Math.max(1, ...list.map((i) => i.endDay ?? i.startDay ?? 1));

/** Put the job's undated, not-done items on the timeline by section (Prep first morning, Finish last afternoon…). */
export async function fillPlan(job: Pick<Job, "id" | "startDate" | "endDate" | "datesSet">, today: string) {
  const list = await db.select().from(items).where(eq(items.jobId, job.id));
  // Same rule as redatePlan: dates set by hand decide; dates from bookings only lengthen the plan.
  const span = jobSpan(job);
  const days = span == null ? planDays(list) : job.datesSet ? span : Math.max(span, planDays(list));
  const start = planStart(job, today);
  const todo = list.filter((i) => !i.startDate && !i.doneAt && i.position >= 0);
  for (const i of todo) {
    const s = slotFor(i.section, days);
    await db.update(items).set({ ...s, startDate: dayToDate(start, s.startDay), dueDate: dayToDate(start, s.endDay) }).where(eq(items.id, i.id));
  }
  return todo.length;
}

/* ---------- order and times, shared by the checklist and the Gantt chart ---------- */

/** Everyone assigned to an item (older items only have assigneeId). */
export const crewOf = (i: Pick<ChecklistItem, "assigneeId" | "assigneeIds">) => (i.assigneeIds?.length ? i.assigneeIds : i.assigneeId ? [i.assigneeId] : []);

/**
 * Who does an item: the people picked by hand, or else everyone on the job's work (`workCrew`)
 * except those a manager unticked.
 */
/** Before the job is scheduled every open item needs a date and someone on it; the timeline is generated from them. */
export function planGaps(list: Pick<ChecklistItem, "id" | "position" | "doneAt" | "startDate" | "dueDate" | "assigneeId" | "assigneeIds" | "excludedIds">[], workCrew: string[]) {
  const open = list.filter((i) => i.position >= 0 && !i.doneAt);
  const missing = open.filter((i) => !i.startDate || !i.dueDate || itemCrew(i, workCrew).length === 0);
  return { total: open.length, missing: missing.map((i) => i.id), filled: open.length > 0 && missing.length === 0 };
}

export function itemCrew(i: Pick<ChecklistItem, "assigneeId" | "assigneeIds" | "excludedIds">, workCrew: string[]) {
  const own = crewOf(i);
  if (own.length) return own;
  const out = new Set(i.excludedIds ?? []);
  return workCrew.filter((id) => !out.has(id));
}

/**
 * How to store the people ticked for an item. Everyone ticked is on the job's work: the item follows
 * the job's crew, minus whoever was unticked (so people added to the job later do it too). Anyone
 * ticked who isn't on the work: exactly the ticked people.
 */
export function crewToSave(ticked: string[], workCrew: string[]) {
  const on = new Set(workCrew);
  if (ticked.every((id) => on.has(id))) {
    const keep = new Set(ticked);
    return { assigneeIds: [] as string[], assigneeId: null, excludedIds: workCrew.filter((id) => !keep.has(id)) };
  }
  return { assigneeIds: ticked, assigneeId: ticked[0] ?? null, excludedIds: [] as string[] };
}

/**
 * The job's window: its start date (or the assumed one) to whichever is later, its end date or the
 * plan's last working day, so a job booked only on day 1 still shows the days its plan covers.
 */
export function jobWindow(job: Pick<Job, "startDate" | "endDate">, list: Pick<ChecklistItem, "startDay" | "dueDate">[], today: string) {
  const from = planStart(job, today);
  const ends = [from, ...(job.endDate ? [job.endDate] : []), ...list.filter((i) => (i.startDay ?? 1) >= 1 && i.dueDate).map((i) => i.dueDate!)].sort();
  return { from, to: ends[ends.length - 1] };
}

/** Crew hours booked on site for the job (each person's on-site time, all days). */
export async function bookedCrewHours(b: Business, jobId: string) {
  const tz = businessTz(b);
  const rows = await db
    .select({ e: schema.scheduleEvents })
    .from(schema.eventStaff)
    .innerJoin(schema.scheduleEvents, eq(schema.scheduleEvents.id, schema.eventStaff.eventId))
    .where(and(eq(schema.scheduleEvents.jobId, jobId), eq(schema.scheduleEvents.type, "job_work")));
  let m = 0;
  for (const r of rows) for (const o of occurrences(r.e, tz)) m += (o.end.getTime() - o.start.getTime()) / 60000;
  return Math.round((m / 60) * 10) / 10;
}

/** Crew hours the job's schedule books: direct (on site) and indirect (prep, travel, material pickups). */
export async function bookedHoursByKind(b: Business, jobId: string) {
  const tz = businessTz(b);
  const rows = await db
    .select({ e: schema.scheduleEvents })
    .from(schema.eventStaff)
    .innerJoin(schema.scheduleEvents, eq(schema.scheduleEvents.id, schema.eventStaff.eventId))
    .where(and(eq(schema.scheduleEvents.jobId, jobId), inArray(schema.scheduleEvents.type, ["job_work", "prep", "travel", "materials"])));
  let direct = 0;
  let indirect = 0;
  for (const r of rows)
    for (const o of occurrences(r.e, tz)) {
      const h = (o.end.getTime() - o.start.getTime()) / 36e5;
      if (r.e.type === "job_work") direct += h;
      else indirect += h;
    }
  return { direct: Math.round(direct * 10) / 10, indirect: Math.round(indirect * 10) / 10 };
}

/**
 * The crew on the job's work: the crew picked under Staffing, plus everyone booked on the job's
 * schedule by hand (not the bookings the checklist makes itself). By default they do every checklist item.
 */
export async function workCrewIds(jobId: string) {
  const [job] = await db.select({ crewIds: schema.jobs.crewIds }).from(schema.jobs).where(eq(schema.jobs.id, jobId));
  const picked = job?.crewIds.length
    ? (await db.select({ id: schema.staffMembers.id }).from(schema.staffMembers).where(and(inArray(schema.staffMembers.id, job.crewIds), eq(schema.staffMembers.active, true)))).map((r) => r.id)
    : [];
  const rows = await db
    .selectDistinct({ id: schema.eventStaff.staffId, name: schema.staffMembers.name })
    .from(schema.eventStaff)
    .innerJoin(schema.scheduleEvents, eq(schema.scheduleEvents.id, schema.eventStaff.eventId))
    .innerJoin(schema.staffMembers, eq(schema.staffMembers.id, schema.eventStaff.staffId))
    .where(and(eq(schema.scheduleEvents.jobId, jobId), eq(schema.scheduleEvents.fromChecklist, false), eq(schema.staffMembers.active, true)))
    .orderBy(asc(schema.staffMembers.name));
  return [...new Set([...picked, ...rows.map((r) => r.id)])];
}

/** Crew members on the job: booked on it (any kind of time) or already on one of its checklist items. */
export async function jobCrewIds(jobId: string, list: Pick<ChecklistItem, "assigneeId" | "assigneeIds">[]) {
  const booked = await db
    .selectDistinct({ id: schema.eventStaff.staffId })
    .from(schema.eventStaff)
    .innerJoin(schema.scheduleEvents, eq(schema.scheduleEvents.id, schema.eventStaff.eventId))
    .where(eq(schema.scheduleEvents.jobId, jobId));
  const [job] = await db.select({ crewIds: schema.jobs.crewIds }).from(schema.jobs).where(eq(schema.jobs.id, jobId));
  return [...new Set([...(job?.crewIds ?? []), ...booked.map((r) => r.id), ...list.flatMap(crewOf)])];
}

/** "09:00" → "9:00 AM". */
export const hm12 = (t: string | null) => {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

/** Every half hour from 5:00 to 21:30, for time pickers. */
export const HALF_HOURS = Array.from({ length: 34 }, (_, k) => `${String(5 + Math.floor(k / 2)).padStart(2, "0")}:${k % 2 ? "30" : "00"}`);

/**
 * The one order the checklist and the Gantt chart both use: notes for before you start, then by
 * date and time, then undated items by section.
 */
export function planOrder<T extends Pick<ChecklistItem, "startDate" | "startTime" | "section" | "position" | "createdAt">>(list: T[]): T[] {
  const sec = (s: string) => ((SECTIONS as readonly string[]).indexOf(s) + 10) % 10;
  const group = (i: T) => (i.startDate ? 1 : i.position < 0 ? 0 : 2);
  return [...list].sort(
    (a, z) =>
      group(a) - group(z) ||
      (a.startDate ?? "").localeCompare(z.startDate ?? "") ||
      (a.startTime ?? "").localeCompare(z.startTime ?? "") ||
      sec(a.section) - sec(z.section) ||
      a.position - z.position ||
      a.createdAt.getTime() - z.createdAt.getTime(),
  );
}

/**
 * Keep the planned days (not done yet) in step with the job's dates: they follow the start date,
 * and when the job is booked for a different number of days, the work stretches to the last day
 * and Finish moves to it (shorter only when the dates were set by hand). Items with dates picked
 * by hand stay put. Returns how many changed.
 */
export async function redatePlan(jobId: string) {
  const [job] = await db.select({ startDate: schema.jobs.startDate, endDate: schema.jobs.endDate, datesSet: schema.jobs.datesSet }).from(schema.jobs).where(eq(schema.jobs.id, jobId));
  if (!job?.startDate) return 0;
  const planned = await db.select().from(items).where(and(eq(items.jobId, jobId), isNotNull(items.startDay)));
  const oldN = Math.max(1, ...planned.map((r) => r.endDay ?? r.startDay ?? 1));
  // Dates picked by hand set the length exactly. Dates that only come from bookings can make the
  // plan longer but not shorter (booking day 1 first mustn't squash a 3-day plan into one day).
  const span = jobSpan(job);
  const n = span == null ? oldN : job.datesSet ? span : Math.max(oldN, span);
  let changed = 0;
  for (const r of planned) {
    if (r.doneAt) continue;
    let a = r.startDay!;
    let z = r.endDay ?? a;
    if (n !== oldN) {
      if (r.section === "Finish" && a === oldN && z === oldN) a = z = n; // finish on the last day
      else if (z === oldN && a >= 1 && (r.section === "Scope" || a < z)) z = Math.max(a, n); // the work runs to the last day
    }
    const startDate = dayToDate(job.startDate, a);
    const dueDate = dayToDate(job.startDate, z);
    if (startDate !== r.startDate || dueDate !== r.dueDate || a !== r.startDay || z !== r.endDay) {
      await db.update(items).set({ startDay: a, endDay: z, startDate, dueDate }).where(eq(items.id, r.id));
      changed++;
    }
  }
  return changed;
}

/** Add the suggested timeline to a job (new jobs get it automatically). */
export async function addSuggestedTimeline(job: Pick<Job, "id" | "leadId" | "name" | "startDate">, today: string) {
  const start = planStart(job, today);
  const rows = await suggestedTimeline(job);
  const [{ top }] = await db.select({ top: sql<number>`coalesce(max(${items.position}), 0)::int` }).from(items).where(eq(items.jobId, job.id));
  return db
    .insert(items)
    .values(rows.map((r, i) => ({ jobId: job.id, section: r.section, label: r.label, detail: r.detail ?? null, startDay: r.startDay, endDay: r.endDay, startTime: r.startTime, endTime: r.endTime, startDate: dayToDate(start, r.startDay), dueDate: dayToDate(start, r.endDay), position: top + 5 + i })))
    .returning();
}

/** The job's checklist, created from the template and quote the first time it's needed. */
export async function checklistFor(job: Pick<Job, "id" | "leadId" | "businessId">): Promise<ChecklistItem[]> {
  const have = await db.select().from(items).where(eq(items.jobId, job.id)).orderBy(asc(items.position), asc(items.createdAt));
  if (have.length) {
    // Untimed rows on a plan that isn't approved yet get a time (prep, travel and pickups are paid time).
    if (have.some((i) => i.position >= 0 && !i.doneAt && i.startDate && !i.startTime)) {
      const { fillMissingTimes } = await import("./plan-fit");
      if (await fillMissingTimes(job.id)) return planOrder(await db.select().from(items).where(eq(items.jobId, job.id)));
    }
    // Catch up with the job's dates (e.g. booked for more days since the plan was made).
    if (await redatePlan(job.id)) {
      await syncChecklistBookings(job.id, { skipDates: true });
      return planOrder(await db.select().from(items).where(eq(items.jobId, job.id)));
    }
    return planOrder(have);
  }
  const [b] = await db.select().from(schema.businesses).where(eq(schema.businesses.id, job.businessId));
  if (!b) return [];
  const tpl = templateFor(b);
  const scope = await scopeLines(job);
  const [full] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, job.id));
  const rows: ChecklistTemplate = [];
  for (const s of SECTIONS) {
    rows.push(...tpl.filter((t) => t.section === s));
    if (s === "Scope") rows.push(...scope.map((x) => ({ section: "Scope", ...x })));
  }
  rows.push(...tpl.filter((t) => !(SECTIONS as readonly string[]).includes(t.section)));
  if (!rows.length) return [];
  // Two requests opening a new job at once: only the first one's insert should stick.
  let fresh = false;
  const made = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${job.id}))`);
    const again = await tx.select().from(items).where(eq(items.jobId, job.id));
    if (again.length) return planOrder(again);
    fresh = true;
    // The suggested timeline goes first in each section (it's what happens when).
    const start = planStart(full, localDay(new Date(), businessTz(b)));
    // "Work: <job>" is only a placeholder for when there's nothing more specific to do.
    const hasScope = rows.some((r) => r.section === "Scope");
    const timeline = (await suggestedTimeline(full)).filter((r) => !(hasScope && r.section === "Scope" && r.label.startsWith("Work: ")));
    const order = (sec: string) => (SECTIONS as readonly string[]).indexOf(sec) * 1000;
    const days = planDays(timeline);
    const at = (r: Slot) => ({ ...r, startDate: dayToDate(start, r.startDay), dueDate: dayToDate(start, r.endDay) });
    // Every item goes on the timeline (Prep the first morning, Finish the last afternoon…), so the list and the Gantt chart match.
    const all = [
      ...(full.crewInstructions?.trim() ? [{ jobId: job.id, section: "Prep", label: "Instructions from the office", detail: full.crewInstructions.trim(), position: -1000 }] : []),
      ...timeline.map((r, i) => ({ jobId: job.id, section: r.section, label: r.label, detail: r.detail ?? null, ...at(r), position: order(r.section) + i })),
      ...rows.map((r, i) => ({ jobId: job.id, section: r.section, label: r.label, detail: r.detail ?? null, ...at(slotFor(r.section, days)), position: order(r.section) + 100 + i * 10 })),
    ];
    const made = await tx.insert(items).values(all).returning();
    // The checklist is the crew's instructions now.
    if (full.crewInstructions) await tx.update(schema.jobs).set({ crewInstructions: null }).where(eq(schema.jobs.id, job.id));
    return planOrder(made);
  });
  // A new plan starts out sized to the quote: its days, daily hours and crew time match the quoted hours.
  if (fresh && full.status === "scheduled" && !full.checklistApprovedAt) {
    const { fitPlanToQuote } = await import("./plan-fit");
    const r = await fitPlanToQuote(job.id);
    if (!("error" in r)) return planOrder(await db.select().from(items).where(eq(items.jobId, job.id)));
  }
  return made;
}

export const checklistProgress = (list: Pick<ChecklistItem, "doneAt">[]) => ({ done: list.filter((i) => i.doneAt).length, total: list.length });

/**
 * One person's checklist items for a day, across their open jobs: items dated on that day that they
 * do (picked, or on the job's crew and not unticked). `onJobs` are jobs they're booked on that day,
 * where items with nobody on them count as theirs too.
 */
export async function myTasksOn(staffIds: string[], businessIds: string[], day: string, onJobs: string[] = []) {
  if (!staffIds.length || !businessIds.length) return [];
  const rows = await db
    .select({ i: items, job: { id: schema.jobs.id, name: schema.jobs.name, number: schema.jobs.number } })
    .from(items)
    .innerJoin(schema.jobs, eq(schema.jobs.id, items.jobId))
    .where(
      and(
        inArray(schema.jobs.businessId, businessIds),
        inArray(schema.jobs.status, ["scheduled", "in_progress"]),
        sql`${items.position} >= 0 and ${items.startDate} <= ${day} and coalesce(${items.dueDate}, ${items.startDate}) >= ${day}`,
      ),
    );
  const crews = new Map<string, string[]>();
  for (const id of [...new Set(rows.map((r) => r.job.id))]) crews.set(id, await workCrewIds(id));
  const mine = rows.filter((r) => {
    const crew = itemCrew(r.i, crews.get(r.job.id) ?? []);
    return crew.length ? crew.some((id) => staffIds.includes(id)) : onJobs.includes(r.job.id);
  });
  return planOrder(mine.map((r) => r.i)).map((i) => ({ i, job: mine.find((r) => r.i.id === i.id)!.job }));
}

/** Done / total per job, for job lists. Jobs with no checklist yet are left out. */
export async function progressFor(jobIds: string[]) {
  if (!jobIds.length) return new Map<string, { done: number; total: number }>();
  const rows = await db
    .select({ jobId: items.jobId, done: sql<number>`count(${items.doneAt})::int`, total: sql<number>`count(*)::int` })
    .from(items)
    .where(inArray(items.jobId, jobIds))
    .groupBy(items.jobId);
  return new Map(rows.map((r) => [r.jobId, { done: r.done, total: r.total }]));
}
