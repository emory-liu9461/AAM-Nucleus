-- Walkthrough times offered to the customer to pick from (/v/<token>).
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "walk_offer" jsonb;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_walk_offer_token_idx" ON "leads" ((walk_offer->>'token'));
