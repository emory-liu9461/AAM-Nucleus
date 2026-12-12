ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "revises_job" boolean DEFAULT false NOT NULL;
