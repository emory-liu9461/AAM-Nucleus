CREATE TABLE IF NOT EXISTS "job_materials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL REFERENCES "jobs"("id") ON DELETE CASCADE,
	"name" text NOT NULL,
	"qty" text,
	"unit" text,
	"note" text,
	"position" integer DEFAULT 0 NOT NULL,
	"picked_at" timestamp with time zone,
	"picked_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "job_materials_job_idx" ON "job_materials" ("job_id", "position");--> statement-breakpoint
-- Whether a job's list was made yet (so removing every line doesn't bring the quote's back).
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "materials_listed" boolean DEFAULT false NOT NULL;
