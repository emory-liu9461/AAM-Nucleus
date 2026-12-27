import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { serveBytes } from "@/lib/lead-media";

/** A photo or video on the customer's quote: only media ticked for the quote, from that quote's request. */
export async function GET(req: Request, { params }: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await params;
  if (!/^[a-f0-9]{32}$/.test(token) || !/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found", { status: 404 });
  const [q] = await db.select({ leadId: schema.quotes.leadId, businessId: schema.quotes.businessId, optionMedia: schema.quotes.optionMedia }).from(schema.quotes).where(eq(schema.quotes.token, token));
  if (!q?.leadId) return new Response("Not found", { status: 404 });
  const [m] = await db.select({ data: schema.leadMedia.data, mime: schema.leadMedia.mime, onQuote: schema.leadMedia.onQuote }).from(schema.leadMedia).where(and(eq(schema.leadMedia.id, id), eq(schema.leadMedia.leadId, q.leadId), eq(schema.leadMedia.businessId, q.businessId)));
  // Shown on the quote, or picked as the picture for one of its options.
  const picked = Object.values(q.optionMedia ?? {}).some((o) => o.photo === id);
  if (!m?.data || !(m.onQuote || picked)) return new Response("Not found", { status: 404 });
  return serveBytes(req, m.data, m.mime ?? "application/octet-stream");
}
