-- Suggestions on a request: the AI thinks it covers several jobs, or it may duplicate another (and what was dismissed).
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "hints" jsonb;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION nucleus_next_job_number(biz uuid) RETURNS text AS $$
DECLARE
  pre text;
  nxt int;
BEGIN
  -- One number at a time per business, so two created together can't get the same one.
  PERFORM pg_advisory_xact_lock(hashtext('job-number:' || biz::text));
  SELECT upper(left(string_agg(left(p, 1), '' ORDER BY ord), 3)) INTO pre
    FROM businesses b, regexp_split_to_table(b.slug, '-') WITH ORDINALITY AS t(p, ord) WHERE b.id = biz;
  SELECT coalesce(max(n), 1000) + 1 INTO nxt FROM (
    SELECT substring(number from '(\d+)$')::int AS n FROM jobs WHERE business_id = biz AND number IS NOT NULL
    UNION ALL
    SELECT substring(number from '(\d+)$')::int FROM leads WHERE business_id = biz AND number IS NOT NULL
    UNION ALL
    -- Numbers of requests merged away live on in the kept request: never hand them out again.
    SELECT substring(m from '(\d+)$')::int FROM leads, jsonb_array_elements_text(coalesce(hints->'mergedFrom', '[]'::jsonb)) m
      WHERE business_id = biz AND m ~ '^J-[A-Z]*-\d+$'
  ) x;
  RETURN 'J-' || coalesce(pre, 'X') || '-' || nxt;
END;
$$ LANGUAGE plpgsql;
