import { sql } from "drizzle-orm";
import { db } from "@/db";

/*
 * Speed to lead: how long a new request waits for its first reply (a text, email or chat message
 * from the business, by a person or the AI, or a call out to them). The first business to answer
 * usually gets the job, so the app shows unanswered leads and the dashboard tracks the time.
 */

/** A lead counts as waiting once it's this old with no reply. */
export const WAIT_MINUTES = 10;

const firstReply = sql`least(
  (select min(m.created_at) from inbox_messages m where m.contact_id = l.contact_id and m.direction = 'out' and m.created_at >= l.created_at),
  (select min(c.created_at) from calls c where c.contact_id = l.contact_id and c.direction = 'out' and c.created_at >= l.created_at)
)`;

/** New leads (last 3 days) nobody has answered yet, oldest first. */
export async function unansweredLeads(businessId: string) {
  const rows = await db.execute(sql`
    select l.id, l.title, coalesce(nullif(trim(concat(ct.first_name, ' ', ct.last_name)), ''), ct.phone, ct.email, 'Someone') as name,
      extract(epoch from now() - l.created_at)::int / 60 as minutes
    from leads l join contacts ct on ct.id = l.contact_id
    where l.business_id = ${businessId} and l.stage = 'new'
      and l.created_at < now() - make_interval(mins => ${WAIT_MINUTES}) and l.created_at > now() - interval '3 days'
      and ${firstReply} is null
    order by l.created_at asc limit 20`);
  return rows as unknown as { id: string; title: string | null; name: string; minutes: number }[];
}

/** Reply times for leads that came in during the period. */
export async function replySpeed(businessIds: string[], from: Date, to: Date) {
  if (!businessIds.length) return null;
  const ids = sql.join(businessIds.map((id) => sql`${id}::uuid`), sql`, `);
  const rows = (await db.execute(sql`
    select extract(epoch from (${firstReply}) - l.created_at) / 60 as m
    from leads l where l.business_id in (${ids}) and l.created_at >= ${from.toISOString()}::timestamptz and l.created_at < ${to.toISOString()}::timestamptz`)) as unknown as { m: number | null }[];
  if (!rows.length) return null;
  const times = rows.map((r) => (r.m == null ? null : Number(r.m))).filter((m): m is number => m != null).sort((a, z) => a - z);
  const share = (max: number) => times.filter((m) => m <= max).length / rows.length;
  return {
    leads: rows.length,
    median: times.length ? times[Math.floor((times.length - 1) / 2)] : null,
    within5: share(5),
    within60: share(60),
    never: rows.length - times.length,
  };
}

/** "4 min", "2 h", "3 days" */
export function waitText(minutes: number) {
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))} min`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h`;
  return `${Math.round(minutes / 1440)} days`;
}
