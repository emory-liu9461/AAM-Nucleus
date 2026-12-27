import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { resolveWork } from "@/lib/field";
import { allow } from "@/lib/rate-limit";
import { PHOTO_MAX, PHOTO_TYPES, VIDEO_MAX, VIDEO_TYPES, embedUrl } from "@/lib/lead-media";

/*
 * Add a walkthrough photo, a short video (recorded in the app) or a video link to a request, for its quote.
 * Anyone who can open the request (crew only for work they're on). One video per request: a new one replaces it.
 */
export async function POST(req: Request) {
  const s = await requireSession();
  const form = await req.formData();
  const w = await resolveWork(s, String(form.get("work") ?? ""));
  if (!w?.lead) return Response.json({ error: "Open the request (before it's a job) to add photos for its quote." }, { status: 404 });
  if (!(await allow(`lead-media:${s.user.id}`, 120, 60))) return Response.json({ error: "Too many uploads this hour." }, { status: 429 });
  const caption = String(form.get("caption") ?? "").trim().slice(0, 200) || null;
  const base = { businessId: w.business.id, leadId: w.lead.id, caption, createdById: s.user.id };
  const link = String(form.get("url") ?? "").trim();
  const done = async (id: string) => {
    revalidatePath("/field", "layout");
    revalidatePath(`/b/${w.business.slug}`, "layout");
    return Response.json({ ok: true, id });
  };
  if (link) {
    if (!embedUrl(link)) return Response.json({ error: "Paste a YouTube, Vimeo or Loom link (set it to unlisted, not private)." }, { status: 400 });
    await db.delete(schema.leadMedia).where(and(eq(schema.leadMedia.leadId, w.lead.id), eq(schema.leadMedia.kind, "video")));
    const [r] = await db.insert(schema.leadMedia).values({ ...base, kind: "video", url: link.slice(0, 500) }).returning({ id: schema.leadMedia.id });
    return done(r.id);
  }
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return Response.json({ error: "Nothing was received." }, { status: 400 });
  const type = file.type.split(";")[0];
  const video = VIDEO_TYPES.includes(type);
  if (!video && !PHOTO_TYPES.includes(type)) return Response.json({ error: "Use a photo (JPG, PNG, WebP) or a video (MP4, WebM, MOV)." }, { status: 415 });
  if (file.size > (video ? VIDEO_MAX : PHOTO_MAX)) return Response.json({ error: video ? "That video is too large (4 MB max). Record it here (60 seconds fits), or upload it to YouTube as unlisted and paste the link." : "Photo is too large (3 MB max after resizing)." }, { status: 413 });
  const buf = Buffer.from(await file.arrayBuffer());
  if (video) await db.delete(schema.leadMedia).where(and(eq(schema.leadMedia.leadId, w.lead.id), eq(schema.leadMedia.kind, "video")));
  const [r] = await db.insert(schema.leadMedia).values({ ...base, kind: video ? "video" : "photo", mime: type, bytes: buf.length, data: buf }).returning({ id: schema.leadMedia.id });
  return done(r.id);
}
