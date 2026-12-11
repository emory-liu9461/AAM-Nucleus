ALTER TABLE "job_checklist_items" ADD COLUMN IF NOT EXISTS "start_time" text;--> statement-breakpoint
ALTER TABLE "job_checklist_items" ADD COLUMN IF NOT EXISTS "end_time" text;--> statement-breakpoint
-- The checklist is now the crew's instructions: move written instructions onto jobs that already have a checklist
-- (jobs without one get them when their checklist is first made).
INSERT INTO "job_checklist_items" ("job_id", "section", "label", "detail", "position")
  SELECT j."id", 'Set-up', 'Instructions from the office', j."crew_instructions", -1000 FROM "jobs" j
  WHERE coalesce(trim(j."crew_instructions"), '') <> '' AND EXISTS (SELECT 1 FROM "job_checklist_items" i WHERE i."job_id" = j."id");--> statement-breakpoint
UPDATE "jobs" j SET "crew_instructions" = NULL
  WHERE j."crew_instructions" IS NOT NULL AND EXISTS (SELECT 1 FROM "job_checklist_items" i WHERE i."job_id" = j."id");
