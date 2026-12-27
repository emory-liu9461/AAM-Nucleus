ALTER TABLE "businesses" ADD COLUMN IF NOT EXISTS "outreach_settings" jsonb;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "prospects" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE cascade,
  "place_id" text NOT NULL,
  "name" text NOT NULL,
  "kind" text NOT NULL,
  "category" text,
  "phone" text,
  "website" text,
  "email" text,
  "email_source" text,
  "address" text,
  "city" text,
  "rating" real,
  "reviews" integer,
  "score" integer DEFAULT 0 NOT NULL,
  "why" text,
  "email_subject" text,
  "email_body" text,
  "call_opener" text,
  "status" text DEFAULT 'new' NOT NULL,
  "list_day" text NOT NULL,
  "notes" text,
  "contacted_at" timestamp with time zone,
  "follow_up_on" text,
  "contact_id" uuid REFERENCES "contacts"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "prospects_place_idx" ON "prospects" ("business_id","place_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "prospects_day_idx" ON "prospects" ("business_id","list_day");
