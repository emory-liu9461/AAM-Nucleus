ALTER TYPE "user_role" ADD VALUE IF NOT EXISTS 'crew';--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "team_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE cascade,
  "job_id" uuid REFERENCES "jobs"("id") ON DELETE cascade,
  "user_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "body" text DEFAULT '' NOT NULL,
  "photo" bytea,
  "photo_mime" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "team_messages_thread_idx" ON "team_messages" ("business_id", "job_id", "created_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "team_reads" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "thread" text NOT NULL,
  "read_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("user_id", "thread")
);
