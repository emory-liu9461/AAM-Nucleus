CREATE TYPE "public"."social_post_status" AS ENUM('draft', 'approved', 'scheduled', 'publishing', 'published', 'failed');--> statement-breakpoint
ALTER TYPE "public"."chat_channel" ADD VALUE 'messenger';--> statement-breakpoint
ALTER TYPE "public"."chat_channel" ADD VALUE 'instagram';--> statement-breakpoint
ALTER TYPE "public"."inbox_channel" ADD VALUE 'messenger';--> statement-breakpoint
ALTER TYPE "public"."inbox_channel" ADD VALUE 'instagram';--> statement-breakpoint
CREATE TABLE "social_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_id" uuid NOT NULL,
	"job_id" uuid,
	"caption" text DEFAULT '' NOT NULL,
	"photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"networks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" "social_post_status" DEFAULT 'draft' NOT NULL,
	"scheduled_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"results" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"token" text NOT NULL,
	"created_by_id" uuid,
	"approved_by_id" uuid,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN "meta_settings" jsonb;--> statement-breakpoint
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_approved_by_id_users_id_fk" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "social_posts_business_idx" ON "social_posts" USING btree ("business_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "social_posts_token_idx" ON "social_posts" USING btree ("token");