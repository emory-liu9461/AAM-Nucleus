import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { recordSite, reviewSettings } from "@/lib/reviews";
import { ReviewForm } from "./ReviewForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "How did we do?", robots: { index: false } };

/**
 * Tracked review link: records the click, then sends the customer to the business's review page.
 * With both Google and Facebook set, they pick one (or both); with none, they leave stars and a comment here.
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
  const { sites } = reviewSettings(row.b);
  if (sites.length === 1) {
    await recordSite(row.req.id, sites[0].key);
    redirect(sites[0].url);
  }
  if (!row.req.clickedAt) await db.update(schema.reviewRequests).set({ clickedAt: new Date() }).where(eq(schema.reviewRequests.id, row.req.id));
  return (
    <main className="flex min-h-screen items-start justify-center p-4 sm:items-center" style={{ ["--accent" as string]: row.b.color }}>
      <div className="card w-full max-w-md space-y-4 p-6">
        <div className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-full" style={{ background: row.b.color }} />
          <span className="font-semibold">{row.b.name}</span>
        </div>
        {sites.length ? (
          <div className="space-y-3" data-review-sites>
            <h1 className="text-xl font-semibold">Thanks{row.first ? `, ${row.first}` : ""}!</h1>
            <p className="text-sm text-muted">If you were happy with the work, a quick review really helps a local business. Pick where you&apos;d like to leave it (or both!):</p>
            {sites.map((s) => (
              <a key={s.key} href={`/r/${token}/go/${s.key}`} className="btn block w-full py-2.5 text-center text-base" style={{ background: s.key === "facebook" ? "#1877F2" : row.b.color }} data-review-site={s.key}>
                Review us on {s.label}
              </a>
            ))}
          </div>
        ) : (
          <ReviewForm token={token} color={row.b.color} name={row.first} business={row.b.name} done={Boolean(row.req.ratedAt)} />
        )}
      </div>
    </main>
  );
}
