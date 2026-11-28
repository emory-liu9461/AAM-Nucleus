import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { loadPhoto } from "@/lib/social-posts";

/*
 * Photo n of a social post, for Facebook/Instagram to download when publishing (and for "Download photos").
 * The post's secret token is the key; nothing else about the post is exposed.
 */
export async function GET(req: Request, { params }: { params: Promise<{ token: string; n: string }> }) {
  const { token, n } = await params;
  const i = Number(n);
  if (!/^[a-f0-9]{32}$/.test(token) || !Number.isInteger(i) || i < 0 || i > 9) return new Response("Not found", { status: 404 });
  const [post] = await db.select({ businessId: schema.socialPosts.businessId, photos: schema.socialPosts.photos }).from(schema.socialPosts).where(eq(schema.socialPosts.token, token));
  const ref = post?.photos[i];
  const photo = ref ? await loadPhoto(post.businessId, ref) : null;
  if (!photo) return new Response("Not found", { status: 404 });
  const ext = photo.mime === "image/png" ? "png" : photo.mime === "image/webp" ? "webp" : "jpg";
  const download = new URL(req.url).searchParams.has("download");
  return new Response(new Uint8Array(photo.data), {
    headers: {
      "Content-Type": photo.mime,
      "Cache-Control": "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      ...(download ? { "Content-Disposition": `attachment; filename="post-photo-${i + 1}.${ext}"` } : {}),
    },
  });
}
