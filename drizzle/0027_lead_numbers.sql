ALTER TABLE "leads" ADD COLUMN "number" text;--> statement-breakpoint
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
  ) x;
  RETURN 'J-' || coalesce(pre, 'X') || '-' || nxt;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION nucleus_job_number() RETURNS trigger AS $$
DECLARE
  ln text;
BEGIN
  IF NEW.number IS NOT NULL THEN RETURN NEW; END IF;
  -- A job made from a request keeps the request's number (unless another job already has it).
  IF NEW.lead_id IS NOT NULL THEN
    SELECT number INTO ln FROM leads WHERE id = NEW.lead_id;
    IF ln IS NOT NULL AND NOT EXISTS (SELECT 1 FROM jobs WHERE business_id = NEW.business_id AND number = ln) THEN
      NEW.number := ln;
      RETURN NEW;
    END IF;
  END IF;
  NEW.number := nucleus_next_job_number(NEW.business_id);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION nucleus_lead_number() RETURNS trigger AS $$
BEGIN
  IF NEW.number IS NULL THEN NEW.number := nucleus_next_job_number(NEW.business_id); END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS leads_number ON leads;
--> statement-breakpoint
CREATE TRIGGER leads_number BEFORE INSERT ON leads FOR EACH ROW EXECUTE FUNCTION nucleus_lead_number();
--> statement-breakpoint
-- Requests that already became a job take that job's number.
UPDATE leads SET number = j.number FROM (
  SELECT DISTINCT ON (lead_id) lead_id, number FROM jobs WHERE lead_id IS NOT NULL AND number IS NOT NULL ORDER BY lead_id, created_at
) j WHERE leads.id = j.lead_id AND leads.number IS NULL;
--> statement-breakpoint
-- The rest get the next numbers, oldest first.
WITH pre AS (
  SELECT b.id, upper(left(string_agg(left(p, 1), '' ORDER BY ord), 3)) AS p
  FROM businesses b, regexp_split_to_table(b.slug, '-') WITH ORDINALITY AS t(p, ord) GROUP BY b.id
), top AS (
  SELECT business_id, max(substring(number from '(\d+)$')::int) AS m FROM (
    SELECT business_id, number FROM jobs WHERE number IS NOT NULL
    UNION ALL SELECT business_id, number FROM leads WHERE number IS NOT NULL
  ) x GROUP BY business_id
), numbered AS (
  SELECT l.id, 'J-' || pre.p || '-' || (coalesce(top.m, 1000) + row_number() OVER (PARTITION BY l.business_id ORDER BY l.created_at, l.id)) AS n
  FROM leads l JOIN pre ON pre.id = l.business_id LEFT JOIN top ON top.business_id = l.business_id WHERE l.number IS NULL
)
UPDATE leads SET number = numbered.n FROM numbered WHERE leads.id = numbered.id;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS leads_number_idx ON leads (business_id, number);
