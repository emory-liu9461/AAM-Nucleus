ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "scope" jsonb;--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN IF NOT EXISTS "walk_setup" jsonb;
