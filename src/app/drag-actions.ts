"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, ScheduleEvent } from "@/db/schema";
import { requireBusiness } from "@/lib/session";
import { addDays, atLocal, businessTz, localDay, localTime } from "@/lib/calendar";
import { crewFor, saveCrew } from "@/lib/staff";
import { setJobWindow } from "@/app/staff-actions";

/**
 * Dragged on the Schedule from one day to another. Job work moves the whole job (every not-done task
 * and its crew bookings, the same number of days); an appointment moves on its own, crew told.
 */
export async function moveOnSchedule(slug: string, eventId: string, fromDay: string, toDay: string): Promise<{ ok?: string; error?: string; jobId?: string; tellCustomer?: boolean }> {
  const { business: b } = await requireBusiness(slug);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDay) || !/^\d{4}-\d{2}-\d{2}$/.test(toDay) || fromDay === toDay) return {};
  const [e] = await db.select().from(schema.scheduleEvents).where(and(eq(schema.scheduleEvents.id, eventId), eq(schema.scheduleEvents.businessId, b.id)));
  if (!e) return { error: "That booking is gone." };
  const shift = Math.round((Date.parse(toDay) - Date.parse(fromDay)) / 864e5);
  const tz = businessTz(b);

  if (e.jobId) {
    const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, e.jobId));
    if (!job) return { error: "Job not found." };
    if (job.status !== "scheduled") return { error: "This job has started: change its days on the job's plan instead." };
    if (job.checklistApprovedAt) return { error: "The plan is approved and locked. Undo the approval on the job to move it." };
    const start = job.startDate ?? localDay(e.startsAt, tz);
    const end = job.endDate ?? start;
    const f = new FormData();
    f.set("startDate", addDays(start, shift));
    f.set("endDate", addDays(end, shift));
    f.set("workHours", job.workHours ?? "");
    // Bookings made by hand for this job (not from its plan) move by the same days, crew told.
    const manual = await db.select().from(schema.scheduleEvents).where(and(eq(schema.scheduleEvents.jobId, job.id), eq(schema.scheduleEvents.fromChecklist, false)));
    for (const m of manual) await shiftEvent(b, m, shift, tz);
    const r = await setJobWindow(slug, job.id, null, f);
    if (r && "error" in r && r.error) return { error: r.error };
    // The customer was told the old dates: the new ones go to them again (Today shows it).
    const told = Boolean(job.scheduleSentAt);
    if (told) await db.update(schema.jobs).set({ scheduleSentAt: null, scheduleConfirmedAt: null }).where(eq(schema.jobs.id, job.id));
    revalidatePath(`/b/${slug}`, "layout");
    return { ok: `Moved ${job.name} ${Math.abs(shift)} day${Math.abs(shift) === 1 ? "" : "s"} ${shift > 0 ? "later" : "earlier"} (the whole plan and its crew bookings).`, jobId: job.id, tellCustomer: told };
  }

  // One appointment (site visit, call, other work): same hours on the new day.
  const { startDay, crew } = await shiftEvent(b, e, shift, tz);
  revalidatePath(`/b/${slug}`, "layout");
  return { ok: `Moved "${e.title}" to ${startDay}.${crew.length ? " The crew on it were sent the new time." : ""}${e.contactId || e.leadId ? " Let the customer know the new day." : ""}` };
}

/** Move a booking by whole days, keeping its local hours; anyone on it gets the new time. */
async function shiftEvent(b: Business, e: ScheduleEvent, shift: number, tz: string) {
  const startDay = addDays(localDay(e.startsAt, tz), shift);
  const endDay = addDays(localDay(e.endsAt, tz), shift);
  await db.update(schema.scheduleEvents).set({ startsAt: atLocal(startDay, localTime(e.startsAt, tz), tz), endsAt: atLocal(endDay, localTime(e.endsAt, tz), tz) }).where(eq(schema.scheduleEvents.id, e.id));
  const crew = (await crewFor([e.id])).get(e.id) ?? [];
  if (crew.length) await saveCrew(b, e.id, crew.map((c) => ({ staffId: c.staffId, role: c.role })), { timeChanged: true }).catch((err) => console.error("crew update:", err));
  return { startDay, crew };
}
