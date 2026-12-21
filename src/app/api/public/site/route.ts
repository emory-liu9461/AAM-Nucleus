import { NextResponse, type NextRequest } from "next/server";
import { and, desc, eq, or, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { normalizeDomain, publicSite } from "@/lib/site-defaults";

/*
 * Public website content for the site/ app.
 *   GET /api/public/site?domain=roofingco.com
 *   GET /api/public/site?slug=arcuscleaning  (previews before a domain is connected: website path or slug)
 * Returns only public information (name, phone, services, reviews…).
 */
export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const domain = normalizeDomain(searchParams.get("domain"));
  const slug = searchParams.get("slug");
  const { businesses } = schema;
  const where = domain ? eq(businesses.domain, domain) : slug && /^[a-z0-9-]{1,64}$/.test(slug) ? or(eq(businesses.sitePath, slug), eq(businesses.slug, slug)) : null;
  if (!where) return NextResponse.json({ error: "Pass ?domain= or ?slug=" }, { status: 400 });
  // A website path wins over another business's slug of the same name.
  const [b] = await db.select().from(businesses).where(and(where, eq(businesses.archived, false))).orderBy(sql`${businesses.sitePath} = ${slug ?? ""} desc nulls last`).limit(1);
  if (!b) return NextResponse.json({ error: "No website for that domain" }, { status: 404 });
  const photos = await db
    .select({ id: schema.projectPhotos.id, caption: schema.projectPhotos.caption, kind: schema.projectPhotos.kind, service: schema.projectPhotos.serviceSlug, area: schema.projectPhotos.areaSlug, width: schema.projectPhotos.width, height: schema.projectPhotos.height, pair: schema.projectPhotos.pairId })
    .from(schema.projectPhotos)
    .where(eq(schema.projectPhotos.businessId, b.id))
    .orderBy(desc(schema.projectPhotos.sortOrder))
    .limit(60);
  return NextResponse.json({ ...publicSite(b), photos }, { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } });
}
