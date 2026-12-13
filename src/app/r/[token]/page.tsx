import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { reviewSettings } from "@/lib/reviews";
import { ReviewForm } from "./ReviewForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "How did we do?", robots: { index: false } };

/**
 * Tracked review link: records the click, then sends the customer to the business's review page
 * (Google, HomeStars…). With no review page set, they leave their stars and a comment right here.
 */
export default async function ReviewPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[\w-]{6,40}$/.test(token)) notFound();
  const [row] = await db
    .select({ req: schema.reviewRequests, b: schema.businesses, first: schema.contacts.firstName })
    .from(schema.reviewRequests)
    .innerJoin(schema.businesses, eq(schema.businesses.id, schema.reviewRequests.businessId))
    .innerJoin(schema.contacts, eq(schema.contacts.id, schema.reviewRequests.contactId))
    .where(eq(schema.reviewRequests.token, token));
  if (!row) notFound();
  if (!row.req.clickedAt) await db.update(schema.reviewRequests).set({ clickedAt: new Date() }).where(eq(schema.reviewRequests.id, row.req.id));
  const link = reviewSettings(row.b).link;
  if (/^https:\/\//.test(link)) redirect(link);
  return (
    <main className="flex min-h-screen items-start justify-center p-4 sm:items-center" style={{ ["--accent" as string]: row.b.color }}>
      <div className="card w-full max-w-md space-y-4 p-6">
        <div className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-full" style={{ background: row.b.color }} />
          <span className="font-semibold">{row.b.name}</span>
        </div>
        <ReviewForm token={token} color={row.b.color} name={row.first} business={row.b.name} done={Boolean(row.req.ratedAt)} />
      </div>
    </main>
  );
}
