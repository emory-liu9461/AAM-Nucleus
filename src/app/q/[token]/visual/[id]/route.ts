import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";

/** A Before/After picture on the customer's quote: only previews ticked for the quote, for that request. */
export async function GET(req: Request, { params }: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await params;
  const which = new URL(req.url).searchParams.get("v") === "before" ? "before" : "after";
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(token) || !/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found", { status: 404 });
  const [q] = await db.select({ leadId: schema.quotes.leadId, businessId: schema.quotes.businessId, optionMedia: schema.quotes.optionMedia }).from(schema.quotes).where(eq(schema.quotes.token, token));
  if (!q?.leadId) return new Response("Not found", { status: 404 });
  const picked = Object.values(q.optionMedia ?? {}).some((o) => o.visual === id); // the picture for a Good / Better / Best choice
  const [v] = await db.select().from(schema.workVisuals).where(and(eq(schema.workVisuals.id, id), eq(schema.workVisuals.leadId, q.leadId), eq(schema.workVisuals.businessId, q.businessId), picked ? undefined : eq(schema.workVisuals.onQuote, true)));
  const data = which === "before" ? v?.before : v?.after;
  if (!v || !v.after || !data) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(data), { headers: { "Content-Type": (which === "before" ? v.beforeMime : v.afterMime) ?? "image/jpeg", "Cache-Control": "private, max-age=3600" } });
}
