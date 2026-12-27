import { redirect } from "next/navigation";

/** Phone & email settings now live under Inbox. */
export default async function PhoneMoved({ params }: { params: Promise<{ slug: string }> }) {
  redirect(`/b/${(await params).slug}/inbox/settings`);
}
