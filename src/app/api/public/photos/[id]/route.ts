import { eq } from "drizzle-orm";
import { db, schema } from "@/db";

/** Widths the websites ask for (srcset); anything else gets the original. */
const WIDTHS = new Set([480, 960]);

/*
 * Public project photo for the websites. Photos never change once uploaded, so cache for a year.
 * ?w=480 or ?w=960 returns a smaller WebP copy, so phones don't download the full 1600px photo.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found", { status: 404 });
  const [p] = await db
    .select({ data: schema.projectPhotos.data, mime: schema.projectPhotos.mime, width: schema.projectPhotos.width, archived: schema.businesses.archived })
    .from(schema.projectPhotos)
    .innerJoin(schema.businesses, eq(schema.businesses.id, schema.projectPhotos.businessId))
    .where(eq(schema.projectPhotos.id, id));
  if (!p || p.archived) return new Response("Not found", { status: 404 });
  const headers = { "Cache-Control": "public, max-age=31536000, s-maxage=31536000, immutable", "Access-Control-Allow-Origin": "*", "X-Content-Type-Options": "nosniff" };
  const w = Number(new URL(req.url).searchParams.get("w"));
  if (WIDTHS.has(w) && (!p.width || p.width > w)) {
    try {
      // Loaded here so a resizing problem never stops the original photo from being served.
      const { default: sharp } = await import("sharp");
      const small = await sharp(p.data).rotate().resize({ width: w, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
      return new Response(new Uint8Array(small), { headers: { ...headers, "Content-Type": "image/webp" } });
    } catch {
      // Fall through to the original if the photo can't be resized.
    }
  }
  return new Response(new Uint8Array(p.data), { headers: { ...headers, "Content-Type": p.mime } });
}
