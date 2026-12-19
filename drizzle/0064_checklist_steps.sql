-- The steps under a checklist item: a list the crew goes through before checking the item off.
ALTER TABLE "job_checklist_items" ADD COLUMN IF NOT EXISTS "steps" text[] DEFAULT '{}'::text[] NOT NULL;
