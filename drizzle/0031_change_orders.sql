CREATE TYPE "change_order_status" AS ENUM ('proposed', 'sent', 'accepted', 'declined', 'void');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "change_orders" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "business_id" uuid NOT NULL REFERENCES "businesses"("id") ON DELETE cascade,
  "job_id" uuid NOT NULL REFERENCES "jobs"("id") ON DELETE cascade,
  "number" text NOT NULL,
  "title" text NOT NULL,
  "description" text,
  "subtotal" integer NOT NULL,
  "tax_amount" integer DEFAULT 0 NOT NULL,
  "tax_label" text,
  "amount" integer NOT NULL,
  "status" "change_order_status" DEFAULT 'proposed' NOT NULL,
  "token" text DEFAULT replace(gen_random_uuid()::text, '-', '') NOT NULL UNIQUE,
  "signed_name" text,
  "decline_reason" text,
  "invoice_id" uuid REFERENCES "invoices"("id") ON DELETE set null,
  "created_by_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "sent_by_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "sent_at" timestamp with time zone,
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "change_orders_job_idx" ON "change_orders" ("job_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "change_orders_number_idx" ON "change_orders" ("business_id", "number");
