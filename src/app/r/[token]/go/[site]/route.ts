import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { recordSite, reviewSettings } from "@/lib/reviews";

/** A review site picked on the tracked review page: note which one, then send them there. */
export async function GET(_: Request, { params }: { params: Promise<{ token: string; site: string }> }) {
  const { token, site } = await params;
  if (!/^[\w-]{6,40}$/.test(token)) return new NextResponse("Not found", { status: 404 });
  const [row] = await db
    .select({ id: schema.reviewRequests.id, b: schema.businesses })
    .from(schema.reviewRequests)
    .innerJoin(schema.businesses, eq(schema.businesses.id, schema.reviewRequests.businessId))
    .where(eq(schema.reviewRequests.token, token));
  const to = row && reviewSettings(row.b).sites.find((s) => s.key === site);
  if (!row || !to) return new NextResponse("Not found", { status: 404 });
  await recordSite(row.id, to.key);
  return NextResponse.redirect(to.url, 303);
}
