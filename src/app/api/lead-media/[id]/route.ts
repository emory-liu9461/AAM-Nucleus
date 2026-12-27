import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { mediaFor, serveBytes } from "@/lib/lead-media";

/** A request's photo or video, for the team. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await requireSession();
  if (!(await mediaFor(s, id))) return new Response("Not found", { status: 404 });
  const [m] = await db.select({ data: schema.leadMedia.data, mime: schema.leadMedia.mime }).from(schema.leadMedia).where(eq(schema.leadMedia.id, id));
  if (!m?.data) return new Response("Not found", { status: 404 });
  return serveBytes(req, m.data, m.mime ?? "application/octet-stream");
}
