ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "checklist_approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "checklist_approved_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
-- Jobs already under way (or with anything ticked off) count as approved, so nothing in progress stops.
UPDATE "jobs" SET "checklist_approved_at" = now()
WHERE "checklist_approved_at" IS NULL
  AND ("status" IN ('in_progress', 'completed', 'closed', 'cancelled')
       OR EXISTS (SELECT 1 FROM "job_checklist_items" i WHERE i."job_id" = "jobs"."id" AND i."done_at" IS NOT NULL));
