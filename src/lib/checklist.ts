import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, ChecklistItem, ChecklistTemplate, Job } from "@/db/schema";

/*
 * Crew checklists. Every job gets one when it's first opened: the business's template (or the
 * default for its trade), plus the exact scope from the accepted quote and any approved change
 * orders, so the crew works on "the north wall of the living room", not "painting".
 * The office edits it (and the crew instructions); the crew ticks items off in the Field app.
 */

const { jobChecklistItems: items } = schema;

export const SECTIONS = ["Set-up", "Protection", "Materials", "Scope", "Finish"] as const;

const PAINTING: ChecklistTemplate = [
  { section: "Set-up", label: "Walk the job with the customer and confirm exactly which walls, ceilings and trim are being painted" },
  { section: "Set-up", label: "Move furniture to the middle of the room or out; take down art, curtains and wall plates" },
  { section: "Protection", label: "Tarps / drop cloths laid over every floor in the work area, edges taped down, no gaps or trip hazards" },
  { section: "Protection", label: "Furniture and fixtures covered with plastic" },
  { section: "Protection", label: "Trim, windows, outlets and edges masked with tape" },
  { section: "Materials", label: "Check every can against the spec before opening: brand, colour name and code, sheen", detail: "Colour and sheen: (fill in, e.g. Benjamin Moore Hale Navy HC-154, eggshell)" },
  { section: "Materials", label: "Box the paint (mix cans of the same colour together) so the colour is even" },
  { section: "Scope", label: "Prep: fill holes and cracks, sand, clean, spot-prime patches" },
  { section: "Finish", label: "Pull tape, touch up, and check every wall in good light (no holidays, drips or lap marks)" },
  { section: "Finish", label: "Put back wall plates, hardware, art and furniture" },
  { section: "Finish", label: "Clean up: tarps and plastic removed, no paint on floors, brushes cleaned off-site" },
  { section: "Finish", label: "After photos taken" },
  { section: "Finish", label: "Walk the customer through the finished work and leave leftover paint labelled" },
];

const CLEANING: ChecklistTemplate = [
  { section: "Set-up", label: "Confirm the rooms and areas included and any special requests with the customer" },
  { section: "Set-up", label: "Note anything fragile, valuable or off-limits before starting" },
  { section: "Protection", label: "Right products for each surface (stone, wood, stainless); test in a hidden spot first" },
  { section: "Scope", label: "Kitchen: counters, sink, appliance fronts, stovetop, cabinet fronts, floor" },
  { section: "Scope", label: "Bathrooms: toilet, tub/shower, sink, mirrors, floor" },
  { section: "Scope", label: "Living areas and bedrooms: dust, vacuum, mop, make beds if asked" },
  { section: "Finish", label: "Walk every room against this list; empty bins" },
  { section: "Finish", label: "After photos taken" },
  { section: "Finish", label: "Lights off, doors locked, alarm set as instructed" },
];

const GENERAL: ChecklistTemplate = [
  { section: "Set-up", label: "Walk the job with the customer and confirm the exact scope" },
  { section: "Set-up", label: "Safety: PPE, ladders checked, power or water off where needed" },
  { section: "Protection", label: "Floors and furniture in the work area protected (tarps, runners, plastic)" },
  { section: "Materials", label: "Materials on site match the spec (model, size, colour, finish)" },
  { section: "Finish", label: "Work checked against the scope and the customer's photos or drawings" },
  { section: "Finish", label: "Clean up: debris removed, area swept or vacuumed" },
  { section: "Finish", label: "After photos taken" },
  { section: "Finish", label: "Walk the customer through the finished work" },
];

/** The checklist a new job starts with: the business's own, or the default for its trade. */
export function templateFor(b: Pick<Business, "trade" | "checklistTemplate">): ChecklistTemplate {
  if (b.checklistTemplate?.length) return b.checklistTemplate;
  if (/paint/i.test(b.trade)) return PAINTING;
  if (/clean|maid|janitor/i.test(b.trade)) return CLEANING;
  return GENERAL;
}

/** Scope lines from the job's accepted quote and approved change orders. */
async function scopeLines(job: Pick<Job, "id" | "leadId">) {
  const [q] = await db
    .select()
    .from(schema.quotes)
    .where(and(job.leadId ? sql`(${schema.quotes.jobId} = ${job.id} or ${schema.quotes.leadId} = ${job.leadId})` : eq(schema.quotes.jobId, job.id), inArray(schema.quotes.status, ["accepted", "sent", "approved"])))
    .orderBy(sql`case ${schema.quotes.status} when 'accepted' then 0 else 1 end`, desc(schema.quotes.createdAt))
    .limit(1);
  const lines: { label: string; detail?: string }[] = [];
  for (const l of (q?.scope ?? "").split(/\r?\n/)) {
    const t = l.replace(/^\s*([-*•·]|\d+[.)])\s*/, "").trim();
    if (t) lines.push({ label: t.slice(0, 300) });
  }
  if (!lines.length) for (const l of q?.items.labour ?? []) if (l.description?.trim()) lines.push({ label: l.description.trim().slice(0, 300) });
  for (const co of await db.select().from(schema.changeOrders).where(and(eq(schema.changeOrders.jobId, job.id), eq(schema.changeOrders.status, "accepted"))))
    lines.push({ label: `Change order ${co.number}: ${co.title}`, detail: co.description ?? undefined });
  return lines;
}

/** The job's checklist, created from the template and quote the first time it's needed. */
export async function checklistFor(job: Pick<Job, "id" | "leadId" | "businessId">): Promise<ChecklistItem[]> {
  const have = await db.select().from(items).where(eq(items.jobId, job.id)).orderBy(asc(items.position), asc(items.createdAt));
  if (have.length) return have;
  const [b] = await db.select().from(schema.businesses).where(eq(schema.businesses.id, job.businessId));
  if (!b) return [];
  const tpl = templateFor(b);
  const scope = await scopeLines(job);
  const rows: ChecklistTemplate = [];
  for (const s of SECTIONS) {
    rows.push(...tpl.filter((t) => t.section === s));
    if (s === "Scope") rows.push(...scope.map((x) => ({ section: "Scope", ...x })));
  }
  rows.push(...tpl.filter((t) => !(SECTIONS as readonly string[]).includes(t.section)));
  if (!rows.length) return [];
  // Two requests opening a new job at once: only the first one's insert should stick.
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${job.id}))`);
    const again = await tx.select().from(items).where(eq(items.jobId, job.id));
    if (again.length) return again.sort((a, z) => a.position - z.position);
    return tx.insert(items).values(rows.map((r, i) => ({ jobId: job.id, section: r.section, label: r.label, detail: r.detail ?? null, position: (i + 1) * 10 }))).returning();
  });
}

export const checklistProgress = (list: Pick<ChecklistItem, "doneAt">[]) => ({ done: list.filter((i) => i.doneAt).length, total: list.length });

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
