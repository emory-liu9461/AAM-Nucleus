import { revalidatePath } from "next/cache";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { markThreadRead, threadAccess } from "@/lib/team-chat";

/* Post a team chat message (text and/or one photo, resized in the browser first). */
const TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 3 * 1024 * 1024;

export async function POST(req: Request) {
  const s = await requireSession();
  const form = await req.formData();
  const thread = String(form.get("thread") ?? "");
  const where = await threadAccess(s, thread);
  if (!where) return Response.json({ error: "Conversation not found" }, { status: 404 });
  const body = String(form.get("body") ?? "").trim().slice(0, 2000);
  const file = form.get("file");
  let photo: Buffer | null = null;
  let mime: string | null = null;
  if (file instanceof File && file.size > 0) {
    if (!TYPES.includes(file.type)) return Response.json({ error: "Use a JPG, PNG or WebP photo" }, { status: 415 });
    if (file.size > MAX_BYTES) return Response.json({ error: "Photo is too large (max 3 MB)" }, { status: 413 });
    photo = Buffer.from(await file.arrayBuffer());
    mime = file.type;
  }
  if (!body && !photo) return Response.json({ error: "Write a message or add a photo" }, { status: 400 });
  await db.insert(schema.teamMessages).values({ businessId: where.business.id, jobId: where.jobId, leadId: where.leadId, userId: s.user.id, body, photo, photoMime: mime });
  await markThreadRead(s.user.id, thread);
  revalidatePath("/", "layout");
  return Response.json({ ok: true });
}
