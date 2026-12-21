import { redirect } from "next/navigation";

/** Social posts moved under Social (notifications sent before the move still link here). */
export default async function OldPost({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  redirect(`/b/${slug}/social/posts/${id}`);
}
