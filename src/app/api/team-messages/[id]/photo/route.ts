import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { threadAccess } from "@/lib/team-chat";

/** A photo from team chat, for people who can see that conversation. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found", { status: 404 });
  const s = await requireSession();
  const [m] = await db.select().from(schema.teamMessages).where(eq(schema.teamMessages.id, id));
  if (!m?.photo || !(await threadAccess(s, m.leadId ? `lead:${m.leadId}` : m.jobId ? `job:${m.jobId}` : `biz:${m.businessId}`))) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(m.photo), { headers: { "Content-Type": m.photoMime ?? "image/jpeg", "Cache-Control": "private, max-age=86400" } });
}
