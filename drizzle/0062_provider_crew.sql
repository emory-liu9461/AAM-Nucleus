ALTER TABLE "staff_members" ADD COLUMN IF NOT EXISTS "provider_id" uuid;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "staff_members" ADD CONSTRAINT "staff_members_provider_id_fk" FOREIGN KEY ("provider_id") REFERENCES "work_providers"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
