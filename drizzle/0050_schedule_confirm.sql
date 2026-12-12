ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "preferred_start" date;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "preferred_from" text;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "preferred_to" text;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "preferred_days" text;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "preferred_note" text;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "schedule_sent_at" timestamp with time zone;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "schedule_confirmed_at" timestamp with time zone;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "schedule_reply" text;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "schedule_reply_at" timestamp with time zone;
ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "preferred_start" date;
ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "preferred_from" text;
ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "preferred_to" text;
ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "preferred_days" text;
ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "preferred_note" text;
-- Jobs already under way, or already planned and approved, count as confirmed with the customer.
UPDATE "jobs" SET "schedule_confirmed_at" = now() WHERE "schedule_confirmed_at" IS NULL AND ("status" <> 'scheduled' OR "checklist_approved_at" IS NOT NULL);
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "crew_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;
