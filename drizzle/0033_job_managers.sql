ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "manager_id" uuid REFERENCES "users"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "job_checklist_items" ADD COLUMN IF NOT EXISTS "start_day" integer;--> statement-breakpoint
ALTER TABLE "job_checklist_items" ADD COLUMN IF NOT EXISTS "end_day" integer;
