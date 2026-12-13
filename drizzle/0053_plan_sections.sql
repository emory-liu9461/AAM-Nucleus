-- Plan sections are now Materials, Prep, Scope and Finish: Set-up and Protection become Prep.
UPDATE "job_checklist_items" SET "section" = 'Prep' WHERE "section" IN ('Set-up', 'Protection');
--> statement-breakpoint
UPDATE "businesses" SET "checklist_template" = replace(replace("checklist_template"::text, '"section": "Set-up"', '"section": "Prep"'), '"section": "Protection"', '"section": "Prep"')::jsonb WHERE "checklist_template" IS NOT NULL;
