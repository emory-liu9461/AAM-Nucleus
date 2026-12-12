import type { ScheduleEvent } from "@/db/schema";
import { BLOCK_KINDS, isCrewOnly, localDay, occurrences } from "@/lib/calendar";
import type { CrewRow } from "@/lib/staff";

/*
 * A job's schedule as a timeline: the same task at the same time for several people is one
 * task with the whole team on it, laid out by day, with where the job is now.
 */

export type TimelineTask = { key: string; day: string; start: Date; end: Date; label: string; crew: { staffId: string; name: string; color: string }[]; eventIds: string[] };
export type TimelineDay = { day: string; tasks: TimelineTask[] };
export type JobTimeline = { days: TimelineDay[]; today: string; dayIndex: number; current: TimelineTask | null; next: TimelineTask | null; done: number; total: number };

export const taskLabel = (e: Pick<ScheduleEvent, "type" | "title">, jobName: string) =>
  isCrewOnly(e.type) ? BLOCK_KINDS[e.type as keyof typeof BLOCK_KINDS] : e.title && e.title !== jobName ? e.title : "On site";

export function jobTimeline(events: ScheduleEvent[], crews: Map<string, CrewRow[]>, jobName: string, tz: string, now: Date): JobTimeline {
  const tasks = new Map<string, TimelineTask>();
  for (const e of events) {
    const label = taskLabel(e, jobName);
    for (const o of occurrences(e, tz)) {
      const key = `${o.start.toISOString()}|${o.end.toISOString()}|${label}`;
      const t = tasks.get(key) ?? { key, day: o.day, start: o.start, end: o.end, label, crew: [], eventIds: [] };
      t.eventIds.push(e.id);
      for (const c of crews.get(e.id) ?? []) if (!t.crew.some((x) => x.staffId === c.staffId)) t.crew.push({ staffId: c.staffId, name: c.name, color: c.color });
      tasks.set(key, t);
    }
  }
  const list = [...tasks.values()].sort((a, b) => a.start.getTime() - b.start.getTime() || a.end.getTime() - b.end.getTime());
  for (const t of list) t.crew.sort((a, b) => a.name.localeCompare(b.name));
  const byDay = new Map<string, TimelineTask[]>();
  for (const t of list) byDay.set(t.day, [...(byDay.get(t.day) ?? []), t]);
  const days = [...byDay.entries()].map(([day, tasks]) => ({ day, tasks }));
  const today = localDay(now, tz);
  const current = list.find((t) => t.start <= now && t.end > now) ?? null;
  const next = list.find((t) => t.start > now) ?? null;
  return {
    days,
    today,
    dayIndex: days.findIndex((d) => d.day === today),
    current,
    next,
    done: list.filter((t) => t.end <= now).length,
    total: list.length,
  };
}
