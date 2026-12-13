ALTER TABLE "job_materials" ADD COLUMN IF NOT EXISTS "unit_cost" integer;--> statement-breakpoint
-- Lines already on a job's pick-up list take their price from the quote they came from (same name).
UPDATE job_materials m SET unit_cost = round((e->>'unitCost')::numeric * 100)
FROM jobs j, quotes q, jsonb_array_elements(coalesce(q.items->'materials', '[]'::jsonb)) e
WHERE m.job_id = j.id AND m.unit_cost IS NULL
  AND q.status = 'accepted' AND NOT q.revises_job
  AND (q.job_id = j.id OR (q.job_id IS NULL AND j.lead_id IS NOT NULL AND q.lead_id = j.lead_id))
  AND lower(trim(e->>'name')) = lower(trim(m.name))
  AND (e->>'unitCost') ~ '^[0-9]+(\.[0-9]+)?$';
