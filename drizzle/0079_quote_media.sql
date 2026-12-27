CREATE TABLE IF NOT EXISTS "lead_media" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE CASCADE,
  "kind" text DEFAULT 'photo' NOT NULL,
  "caption" text,
  "mime" text,
  "bytes" integer DEFAULT 0 NOT NULL,
  "data" bytea,
  "url" text,
  "on_quote" boolean DEFAULT true NOT NULL,
  "created_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "lead_media_lead_idx" ON "lead_media" ("lead_id");
ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "option_media" jsonb;
