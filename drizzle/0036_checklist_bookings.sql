-- Crew bookings made from the job's checklist (an item with a time and crew books them).
ALTER TABLE "schedule_events" ADD COLUMN IF NOT EXISTS "from_checklist" boolean DEFAULT false NOT NULL;
