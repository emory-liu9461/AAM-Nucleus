ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "crew_instructions" text;--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN IF NOT EXISTS "checklist_template" jsonb;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "job_checklist_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "job_id" uuid NOT NULL REFERENCES "jobs"("id") ON DELETE cascade,
  "section" text DEFAULT 'Work' NOT NULL,
  "label" text NOT NULL,
  "detail" text,
  "position" integer DEFAULT 0 NOT NULL,
  "done_at" timestamp with time zone,
  "done_by_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "note" text,
  "start_date" date,
  "due_date" date,
  "assignee_id" uuid REFERENCES "staff_members"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "job_checklist_job_idx" ON "job_checklist_items" ("job_id", "position");
--> statement-breakpoint
ALTER TYPE "event_type" ADD VALUE IF NOT EXISTS 'travel';--> statement-breakpoint
ALTER TYPE "event_type" ADD VALUE IF NOT EXISTS 'materials';--> statement-breakpoint
ALTER TYPE "event_type" ADD VALUE IF NOT EXISTS 'break';
--> statement-breakpoint
ALTER TYPE "event_type" ADD VALUE IF NOT EXISTS 'prep';
