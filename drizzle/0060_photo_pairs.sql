ALTER TABLE "project_photos" ADD COLUMN IF NOT EXISTS "pair_id" uuid;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "project_photos" ADD CONSTRAINT "project_photos_pair_id_fk" FOREIGN KEY ("pair_id") REFERENCES "project_photos"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
