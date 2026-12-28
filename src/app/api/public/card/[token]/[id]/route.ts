import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { loadPhoto } from "@/lib/social-posts";

/** A post's drawn card as a PNG (the post's secret token is the key), for previews in Nucleus. */
export async function GET(_: Request, { params }: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await params;
  if (!/^[a-f0-9]{32}$/.test(token) || !/^[a-f0-9]{16}$/.test(id)) return new Response("Not found", { status: 404 });
  const [post] = await db.select({ businessId: schema.socialPosts.businessId, photos: schema.socialPosts.photos }).from(schema.socialPosts).where(eq(schema.socialPosts.token, token));
  const ref = post?.photos.find((p) => p.source === "card" && p.id === id);
  const photo = ref ? await loadPhoto(post.businessId, ref) : null;
  if (!photo) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(photo.data), { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" } });
}
