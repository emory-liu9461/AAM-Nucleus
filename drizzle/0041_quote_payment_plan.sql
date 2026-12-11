-- How the customer pays for a quote: deposit, progress payments and balance, with when each is due.
ALTER TABLE "quotes" ADD COLUMN IF NOT EXISTS "payment_plan" jsonb;
