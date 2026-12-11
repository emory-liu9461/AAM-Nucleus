ALTER TABLE "job_checklist_items" ADD COLUMN IF NOT EXISTS "excluded_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;
