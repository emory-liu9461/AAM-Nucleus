import { sql } from "drizzle-orm";
import { db } from "@/db";

/**
 * Finished jobs from the last 12 months whose customer was never asked for a review: one job per
 * customer (their latest), skipping anyone who opted out of texts and has no email.
 */
export async function pastCustomersToAsk(businessId: string): Promise<string[]> {
  const rows = (await db.execute(sql`
    select distinct on (j.contact_id) j.id
    from jobs j join contacts c on c.id = j.contact_id
    where j.business_id = ${businessId} and j.status in ('completed', 'closed')
      and coalesce(j.confirmed_at, j.end_date::timestamptz, j.created_at) > now() - interval '12 months'
      and not exists (select 1 from review_requests r join jobs j2 on j2.id = r.job_id where j2.contact_id = j.contact_id)
      and ((c.phone is not null and not c.sms_opt_out) or c.email is not null)
    order by j.contact_id, coalesce(j.confirmed_at, j.end_date::timestamptz, j.created_at) desc`)) as unknown as { id: string }[];
  return rows.map((r) => r.id);
}
