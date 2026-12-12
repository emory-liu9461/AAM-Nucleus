import { and, gte, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { ChecklistItem } from "@/db/schema";
import { itemKind } from "./checklist-bookings";
import { itemCrew, planOrder, workCrewIds } from "./checklist";
import type { Visit } from "./field";

const mins = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3);

/** The key a visit card's tasks are filed under. */
export const visitKey = (v: Pick<Visit, "eventId" | "day">) => `${v.eventId}|${v.day}`;

/**
 * The checklist items each Field schedule card is for: the job's items on that day, put on the block
 * of the same kind (prep, travel, work…) whose time they fall in; untimed items go on the day's work.
 * With staff ids, only items those people do (or everyone on the job does).
 */
export async function tasksForVisits(visits: Visit[], tz: (v: Visit) => string, me: string[] | null) {
  const out = new Map<string, ChecklistItem[]>();
  const jobVisits = visits.filter((v) => v.work.kind === "job");
  const jobIds = [...new Set(jobVisits.map((v) => v.work.id))];
  if (!jobIds.length) return out;
  const rows = await db.select().from(schema.jobChecklistItems).where(and(inArray(schema.jobChecklistItems.jobId, jobIds), gte(schema.jobChecklistItems.position, 0)));
  const crews = new Map<string, string[]>();
  for (const id of jobIds) crews.set(id, await workCrewIds(id));
  for (const i of planOrder(rows)) {
    if (!i.startDate) continue;
    const crew = itemCrew(i, crews.get(i.jobId) ?? []);
    if (me && crew.length && !crew.some((id) => me.includes(id))) continue;
    const kind = itemKind(i);
    for (const day of new Set(jobVisits.filter((v) => v.work.id === i.jobId).map((v) => v.day))) {
      if (i.startDate > day || (i.dueDate ?? i.startDate) < day) continue;
      const blocks = jobVisits.filter((v) => v.work.id === i.jobId && v.day === day);
      const at = (v: Visit) => {
        const t = new Intl.DateTimeFormat("en-GB", { timeZone: tz(v), hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
        return [mins(t.format(v.start)), mins(t.format(v.end)) || 24 * 60];
      };
      const inTime = (v: Visit) => {
        if (!i.startTime) return false;
        const [a, b] = at(v);
        const s = mins(i.startTime), e = i.endTime ? mins(i.endTime) : s + 1;
        return s < b && e > a;
      };
      const pick =
        blocks.find((v) => v.type === kind && inTime(v)) ??
        blocks.find((v) => v.type === kind) ??
        blocks.find((v) => v.type === "job_work" && inTime(v)) ??
        blocks.find((v) => v.type === "job_work") ??
        blocks.find(inTime) ??
        blocks[0];
      if (!pick) continue;
      const k = visitKey(pick);
      out.set(k, [...(out.get(k) ?? []), i]);
    }
  }
  return out;
}
