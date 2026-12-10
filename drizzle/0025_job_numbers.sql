ALTER TABLE "jobs" ADD COLUMN "number" text;--> statement-breakpoint
CREATE OR REPLACE FUNCTION nucleus_job_number() RETURNS trigger AS $$
DECLARE
  pre text;
  nxt int;
BEGIN
  IF NEW.number IS NOT NULL THEN RETURN NEW; END IF;
  -- One job at a time per business, so two jobs created together can't get the same number.
  PERFORM pg_advisory_xact_lock(hashtext('job-number:' || NEW.business_id::text));
  SELECT upper(left(string_agg(left(p, 1), '' ORDER BY ord), 3)) INTO pre
    FROM businesses b, regexp_split_to_table(b.slug, '-') WITH ORDINALITY AS t(p, ord) WHERE b.id = NEW.business_id;
  SELECT coalesce(max(substring(number from '(\d+)$')::int), 1000) + 1 INTO nxt FROM jobs WHERE business_id = NEW.business_id;
  NEW.number := 'J-' || coalesce(pre, 'X') || '-' || nxt;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS jobs_number ON jobs;
--> statement-breakpoint
CREATE TRIGGER jobs_number BEFORE INSERT ON jobs FOR EACH ROW EXECUTE FUNCTION nucleus_job_number();
--> statement-breakpoint
WITH pre AS (
  SELECT b.id, upper(left(string_agg(left(p, 1), '' ORDER BY ord), 3)) AS p
  FROM businesses b, regexp_split_to_table(b.slug, '-') WITH ORDINALITY AS t(p, ord) GROUP BY b.id
), numbered AS (
  SELECT j.id, 'J-' || pre.p || '-' || (1000 + row_number() OVER (PARTITION BY j.business_id ORDER BY j.created_at, j.id)) AS n
  FROM jobs j JOIN pre ON pre.id = j.business_id WHERE j.number IS NULL
)
UPDATE jobs SET number = numbered.n FROM numbered WHERE jobs.id = numbered.id;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS jobs_business_number_idx ON jobs (business_id, number);
