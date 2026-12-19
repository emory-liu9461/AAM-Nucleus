-- Marketing autopilot: settings, and markers so each automation acts once.
ALTER TABLE "businesses" ADD COLUMN IF NOT EXISTS "marketing_settings" jsonb;--> statement-breakpoint
ALTER TABLE "review_requests" ADD COLUMN IF NOT EXISTS "share_ok" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "review_requests" ADD COLUMN IF NOT EXISTS "reused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "referral_nudged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "winback_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "follow_ups" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "follow_up_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "social_posts" ADD COLUMN IF NOT EXISTS "origin" text;
