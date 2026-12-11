import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { resolveWork } from "./field";
import type { Business, User } from "@/db/schema";

/** A preview this person may see or change (it belongs to work they can open). */
export async function visualFor(s: { user: User; businesses: Business[] }, id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const [v] = await db.select().from(schema.workVisuals).where(eq(schema.workVisuals.id, id));
  if (!v) return null;
  const w = await resolveWork(s, (v.leadId ?? v.jobId)!);
  return w && w.business.id === v.businessId ? { v, w } : null;
}

/** Previews for a request (and the job made from it) or a job, newest first, without the image bytes. */
export async function visualsFor(w: { leadId?: string | null; jobId?: string | null }) {
  const { or, desc } = await import("drizzle-orm");
  const where = [w.leadId ? eq(schema.workVisuals.leadId, w.leadId) : undefined, w.jobId ? eq(schema.workVisuals.jobId, w.jobId) : undefined].filter(Boolean);
  if (!where.length) return [];
  return db
    .select({ id: schema.workVisuals.id, prompt: schema.workVisuals.prompt, ok: schema.workVisuals.afterMime, error: schema.workVisuals.error, onQuote: schema.workVisuals.onQuote, createdAt: schema.workVisuals.createdAt })
    .from(schema.workVisuals)
    .where(or(...where))
    .orderBy(desc(schema.workVisuals.createdAt));
}
