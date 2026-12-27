ALTER TYPE "lead_source" ADD VALUE IF NOT EXISTS 'lsa';
--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "wait_alerted_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN IF NOT EXISTS "partner_kind" text;
--> statement-breakpoint
ALTER TABLE "social_posts" ADD COLUMN IF NOT EXISTS "metrics" jsonb DEFAULT '{}'::jsonb NOT NULL;
