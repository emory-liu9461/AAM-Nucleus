ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "options" jsonb;
ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "base_option_name" text;
ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "chosen_option" integer;
