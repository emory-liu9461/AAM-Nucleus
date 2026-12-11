CREATE TABLE IF NOT EXISTS "work_visuals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE cascade,
  "lead_id" uuid REFERENCES "leads"("id") ON DELETE cascade,
  "job_id" uuid REFERENCES "jobs"("id") ON DELETE cascade,
  "prompt" text NOT NULL,
  "before_mime" text NOT NULL,
  "before" bytea NOT NULL,
  "after_mime" text,
  "after" bytea,
  "error" text,
  "on_quote" boolean DEFAULT true NOT NULL,
  "created_by_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_visuals_lead_idx" ON "work_visuals" ("lead_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_visuals_job_idx" ON "work_visuals" ("job_id");
