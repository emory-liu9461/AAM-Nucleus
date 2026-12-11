-- Closed: a completed job that's fully paid. Fully paid is worked out from the job's invoices, or set by hand.
ALTER TYPE "job_status" ADD VALUE IF NOT EXISTS 'closed';--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "paid_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "paid_by_id" uuid REFERENCES "users"("id") ON DELETE set null;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "paid_manually" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "closed_at" timestamp with time zone;
