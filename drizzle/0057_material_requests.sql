-- The crew can ask for materials that aren't on the list; a manager approves them before they count.
ALTER TABLE "job_materials" ADD COLUMN IF NOT EXISTS "pending" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "job_materials" ADD COLUMN IF NOT EXISTS "requested_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "job_materials" ADD COLUMN IF NOT EXISTS "approved_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "job_materials" ADD COLUMN IF NOT EXISTS "approved_at" timestamp with time zone;
