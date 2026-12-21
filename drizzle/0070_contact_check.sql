-- Did the customer confirm their phone/email (and address) were really theirs?
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "contact_check" jsonb;
