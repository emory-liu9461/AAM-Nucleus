-- Each business's path on the shared website preview address, e.g. aam-nucleus-site.vercel.app/arcuscleaning
ALTER TABLE "businesses" ADD COLUMN IF NOT EXISTS "site_path" text;
CREATE UNIQUE INDEX IF NOT EXISTS "businesses_site_path_unique" ON "businesses" ("site_path");
