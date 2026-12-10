ALTER TABLE "inbox_messages" ADD COLUMN "lead_id" uuid;--> statement-breakpoint
ALTER TABLE "inbox_messages" ADD CONSTRAINT "inbox_messages_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inbox_lead_idx" ON "inbox_messages" USING btree ("lead_id");