CREATE TABLE IF NOT EXISTS "work_providers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "company" text NOT NULL,
  "contact_name" text,
  "trade" text,
  "phone" text,
  "email" text,
  "notes" text,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "work_providers_business_idx" ON "work_providers" ("business_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "provider_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "provider_id" uuid NOT NULL REFERENCES "work_providers"("id") ON DELETE RESTRICT,
  "quote_id" uuid REFERENCES "quotes"("id") ON DELETE SET NULL,
  "job_id" uuid REFERENCES "jobs"("id") ON DELETE SET NULL,
  "status" text DEFAULT 'requested' NOT NULL,
  "request" text,
  "price" integer,
  "included" text,
  "days" integer,
  "quoted_at" timestamp with time zone,
  "used_at" timestamp with time zone,
  "crew" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "done_at" timestamp with time zone,
  "token" text DEFAULT replace(gen_random_uuid()::text, '-', '') NOT NULL UNIQUE,
  "created_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "provider_jobs_quote_idx" ON "provider_jobs" ("quote_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "provider_jobs_job_idx" ON "provider_jobs" ("job_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "provider_payouts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE CASCADE,
  "provider_job_id" uuid NOT NULL REFERENCES "provider_jobs"("id") ON DELETE CASCADE,
  "amount" integer NOT NULL,
  "paid_on" date NOT NULL,
  "method" text DEFAULT 'etransfer' NOT NULL,
  "reference" text,
  "cost_id" uuid REFERENCES "job_costs"("id") ON DELETE SET NULL,
  "created_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "provider_payouts_job_idx" ON "provider_payouts" ("provider_job_id");
