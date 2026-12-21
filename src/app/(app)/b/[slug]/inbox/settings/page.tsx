import { redirect } from "next/navigation";

/** Phone & email settings moved under Social. */
export default async function OldInboxSettings({ params }: { params: Promise<{ slug: string }> }) {
  redirect(`/b/${(await params).slug}/social/phone`);
}
