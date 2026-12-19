-- Buffer connection and the weekly Claude post planner.
ALTER TABLE "businesses" ADD COLUMN IF NOT EXISTS "buffer_settings" jsonb;
