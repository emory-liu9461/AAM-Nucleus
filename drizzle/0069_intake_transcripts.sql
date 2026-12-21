-- Voicemail transcripts (read into the job description).
ALTER TABLE "calls" ADD COLUMN IF NOT EXISTS "transcript" text;
