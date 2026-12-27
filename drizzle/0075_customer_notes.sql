-- The customer's own notes for the crew (gate code, pets, parking) and a request to move a booked visit, from the project page.
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "customer_notes" text;
--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "customer_notes_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "visit_change" text;
--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "visit_change_at" timestamp with time zone;
