-- A job can have several managers (each can run its schedule, timing and checklist).
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "manager_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
UPDATE "jobs" SET "manager_ids" = ARRAY["manager_id"] WHERE "manager_id" IS NOT NULL AND "manager_ids" = '{}';
