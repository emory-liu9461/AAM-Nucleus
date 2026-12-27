-- Marketing autopilot: when a quiet request got its one "still looking?" check-in.
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "revived_at" timestamp with time zone;
