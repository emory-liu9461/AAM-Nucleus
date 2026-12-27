ALTER TABLE "businesses" ADD COLUMN IF NOT EXISTS "test_settings" jsonb;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "is_test" boolean DEFAULT false NOT NULL;
