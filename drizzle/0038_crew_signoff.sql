-- Crew sign off each checklist item with photos and the time it was finished, and answer each booking.
ALTER TABLE "job_checklist_items" ADD COLUMN IF NOT EXISTS "photo_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "event_staff" ADD COLUMN IF NOT EXISTS "response" text;--> statement-breakpoint
ALTER TABLE "event_staff" ADD COLUMN IF NOT EXISTS "responded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "event_staff" ADD COLUMN IF NOT EXISTS "response_note" text;--> statement-breakpoint
ALTER TABLE "job_photos" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'progress' NOT NULL;
