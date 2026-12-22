-- Recurring service: a job's repeating visit plan, and which schedule entries it made.
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "recurring" jsonb;
--> statement-breakpoint
ALTER TABLE "schedule_events" ADD COLUMN IF NOT EXISTS "recurring" boolean DEFAULT false NOT NULL;
