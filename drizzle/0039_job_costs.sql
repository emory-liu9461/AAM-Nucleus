-- Job costing: receipts and invoices the crew photograph (materials and other costs), and what each crew member costs per hour.
ALTER TABLE "staff_members" ADD COLUMN IF NOT EXISTS "hourly_cost" integer;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "job_costs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE cascade,
	"job_id" uuid NOT NULL REFERENCES "jobs"("id") ON DELETE cascade,
	"kind" text DEFAULT 'material' NOT NULL,
	"vendor" text,
	"amount" integer DEFAULT 0 NOT NULL,
	"spent_on" date,
	"note" text,
	"photo_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"created_by_id" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "job_costs_job_idx" ON "job_costs" ("job_id");
