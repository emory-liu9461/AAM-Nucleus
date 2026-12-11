-- The manager checks the finished work: send items back to the crew, or approve and complete the job.
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "reviewed_by_id" uuid REFERENCES "users"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "review_note" text;--> statement-breakpoint
ALTER TABLE "job_checklist_items" ADD COLUMN IF NOT EXISTS "returned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "job_checklist_items" ADD COLUMN IF NOT EXISTS "returned_note" text;--> statement-breakpoint
ALTER TABLE "job_checklist_items" ADD COLUMN IF NOT EXISTS "returned_by_id" uuid REFERENCES "users"("id") ON DELETE set null;
