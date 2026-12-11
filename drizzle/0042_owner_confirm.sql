-- Two checks before a job is complete: the manager checks the work (reviewed_*), then the owner confirms it's done (confirmed_*).
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "confirmed_by_id" uuid REFERENCES "users"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "confirm_note" text;
