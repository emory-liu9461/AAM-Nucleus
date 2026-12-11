ALTER TABLE "schedule_events" ADD COLUMN IF NOT EXISTS "lead_id" uuid REFERENCES "leads"("id") ON DELETE set null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "events_lead_idx" ON "schedule_events" ("lead_id");--> statement-breakpoint
ALTER TABLE "team_messages" ADD COLUMN IF NOT EXISTS "lead_id" uuid REFERENCES "leads"("id") ON DELETE cascade;--> statement-breakpoint
ALTER TABLE "team_messages" ADD COLUMN IF NOT EXISTS "system" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "team_messages_lead_idx" ON "team_messages" ("lead_id", "created_at");--> statement-breakpoint
-- Existing site visits: link them to the customer's newest open request in that business.
UPDATE schedule_events e SET lead_id = (
  SELECT l.id FROM leads l WHERE l.contact_id = e.contact_id AND l.business_id = e.business_id AND l.stage NOT IN ('won', 'lost')
  ORDER BY l.created_at DESC LIMIT 1
) WHERE e.type = 'site_visit' AND e.job_id IS NULL AND e.lead_id IS NULL AND e.contact_id IS NOT NULL;
