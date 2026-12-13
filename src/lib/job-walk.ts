import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { JobWalk } from "@/db/schema";

/** What a walk of the job with the customer should cover before quoting. */
export const WALK_ITEMS: [string, string][] = [
  ["measured", "Measured the areas"],
  ["scope", "Went over the scope with the customer"],
  ["access", "Checked access, parking, power and water"],
  ["photos", "Took before photos"],
  ["finishes", "Noted materials, colours or finishes"],
  ["risks", "Noted risks (repairs, hidden damage, pets, furniture)"],
];
export const walkItemLabel = (k: string) => WALK_ITEMS.find(([x]) => x === k)?.[1] ?? k;

export type WalkStatus = {
  state: "done" | "skipped" | "booked" | "missed" | "none";
  walk: JobWalk | null;
  visitAt: Date | null; // the next (or last) site visit, if one is booked
  detail: string;
};

const day = (d: Date | string, tz: string) => new Date(d).toLocaleDateString("en-US", { timeZone: tz, month: "short", day: "numeric", year: "numeric" });

/** Whether the job was walked with the customer, for a request. */
export async function walkStatus(leadId: string | null, tz: string): Promise<WalkStatus> {
  if (!leadId) return { state: "none", walk: null, visitAt: null, detail: "No request linked, so there's no job walk on record" };
  const [lead] = await db.select({ walk: schema.leads.jobWalk }).from(schema.leads).where(eq(schema.leads.id, leadId));
  const walk = lead?.walk ?? null;
  const visits = await db
    .select({ startsAt: schema.scheduleEvents.startsAt, endsAt: schema.scheduleEvents.endsAt })
    .from(schema.scheduleEvents)
    .where(and(eq(schema.scheduleEvents.leadId, leadId), eq(schema.scheduleEvents.type, "site_visit")))
    .orderBy(asc(schema.scheduleEvents.startsAt));
  const now = new Date();
  const next = visits.find((v) => v.endsAt > now);
  const last = [...visits].reverse().find((v) => v.endsAt <= now);
  if (walk && !walk.skipped)
    return { state: "done", walk, visitAt: last?.startsAt ?? null, detail: `Walked with the customer on ${day(walk.at, tz)} by ${walk.byName}${walk.covered.length ? `: ${walk.covered.length} of ${WALK_ITEMS.length} points covered` : ""}` };
  if (walk?.skipped) return { state: "skipped", walk, visitAt: null, detail: `Quoted without a walk (${walk.byName}): ${walk.skipped}` };
  if (next) return { state: "booked", walk: null, visitAt: next.startsAt, detail: `Site visit booked for ${day(next.startsAt, tz)}, not walked yet` };
  if (last) return { state: "missed", walk: null, visitAt: last.startsAt, detail: `The site visit on ${day(last.startsAt, tz)} wasn't marked as walked with the customer` };
  return { state: "none", walk: null, visitAt: null, detail: "Not walked with the customer, and no site visit booked" };
}
