-- A review page of our own (when no Google link is set): the customer's stars and comment.
ALTER TABLE "review_requests" ADD COLUMN IF NOT EXISTS "rating" integer;--> statement-breakpoint
ALTER TABLE "review_requests" ADD COLUMN IF NOT EXISTS "comment" text;--> statement-breakpoint
ALTER TABLE "review_requests" ADD COLUMN IF NOT EXISTS "rated_at" timestamp with time zone;--> statement-breakpoint
-- Referrals: each customer's own link, who referred a request, and the discount they earn.
ALTER TABLE "businesses" ADD COLUMN IF NOT EXISTS "referral_settings" jsonb;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN IF NOT EXISTS "referral_code" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "contacts_referral_code" ON "contacts" ("referral_code");--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "referred_by_id" uuid REFERENCES "contacts"("id") ON DELETE SET NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "referral_rewards" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "referrer_id" uuid NOT NULL REFERENCES "contacts"("id") ON DELETE CASCADE,
  "lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "value" integer NOT NULL,
  "status" text DEFAULT 'earned' NOT NULL,
  "quote_id" uuid REFERENCES "quotes"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "used_at" timestamp with time zone
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "referral_rewards_lead" ON "referral_rewards" ("lead_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "referral_rewards_referrer" ON "referral_rewards" ("referrer_id", "status");
