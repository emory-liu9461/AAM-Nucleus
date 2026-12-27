import { redirect } from "next/navigation";

/** The optimizer now lives on the Stats tab. */
export default async function OptimizeRedirect({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  redirect(`/b/${slug}/social/stats#optimize`);
}
