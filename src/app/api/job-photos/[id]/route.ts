import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getSession, isCrew } from "@/lib/session";
import { onJob } from "@/lib/field";

/** A job photo for the team (sign-off photos and receipts aren't on the customer's page): signed-in people who can open the job. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await getSession();
  if (!s || !/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found", { status: 404 });
  const [row] = await db.select({ businessId: schema.jobPhotos.businessId, jobId: schema.jobPhotos.jobId, mime: schema.jobPhotos.mime, data: schema.jobPhotos.data }).from(schema.jobPhotos).where(eq(schema.jobPhotos.id, id));
  const mine = row && (s.businesses.some((b) => b.id === row.businessId) || s.user.role === "owner");
  if (!row || !mine || (isCrew(s.user) && !(await onJob(s.user, s.businesses, row.jobId)))) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(row.data), { headers: { "Content-Type": row.mime, "Cache-Control": "private, max-age=86400" } });
}
