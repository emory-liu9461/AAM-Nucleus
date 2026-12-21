import { redirect } from "next/navigation";

/** Social posts moved under Social. */
export default async function OldPosts({ params }: { params: Promise<{ slug: string }> }) {
  redirect(`/b/${(await params).slug}/social/posts`);
}
