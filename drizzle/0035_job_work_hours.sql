ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "work_hours" numeric(7, 1);--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "dates_set" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
-- Several crew members per checklist item.
ALTER TABLE "job_checklist_items" ADD COLUMN IF NOT EXISTS "assignee_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
UPDATE "job_checklist_items" SET "assignee_ids" = ARRAY["assignee_id"] WHERE "assignee_id" IS NOT NULL AND "assignee_ids" = '{}';--> statement-breakpoint
-- Planned items made before items had times get the suggested times for their section.
UPDATE "job_checklist_items" SET
  "start_time" = CASE
    WHEN "label" LIKE 'Order / pick up%' THEN '15:00' WHEN "label" LIKE 'Prep / load%' THEN '07:30' WHEN "label" LIKE 'Travel to site%' THEN '08:00'
    WHEN "section" = 'Set-up' THEN '08:30' WHEN "section" = 'Protection' THEN '09:30' WHEN "section" = 'Materials' THEN '10:00'
    WHEN "section" = 'Scope' THEN '10:30' WHEN "section" = 'Finish' THEN '15:00' END,
  "end_time" = CASE
    WHEN "label" LIKE 'Order / pick up%' THEN '16:00' WHEN "label" LIKE 'Prep / load%' THEN '08:00' WHEN "label" LIKE 'Travel to site%' THEN '08:30'
    WHEN "section" = 'Set-up' THEN '09:30' WHEN "section" = 'Protection' THEN '10:00' WHEN "section" = 'Materials' THEN '10:30'
    WHEN "section" = 'Scope' THEN '16:00' WHEN "section" = 'Finish' THEN '16:30' END
WHERE "start_day" IS NOT NULL AND "start_time" IS NULL AND "end_time" IS NULL AND "done_at" IS NULL;
