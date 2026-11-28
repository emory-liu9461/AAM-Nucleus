import { safeEqual } from "@/lib/auth";
import { publishDuePosts } from "@/lib/social-posts";
import { appBase } from "@/lib/twilio";

/*
 * Publishes scheduled social posts that are due (Instagram can't be scheduled through its API).
 * Runs with the daily cron; for exact times, call it every 5–15 minutes from a free scheduler
 * (e.g. cron-job.org) with the header "Authorization: Bearer <CRON_SECRET>".
 */
export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const given = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? new URL(req.url).searchParams.get("key") ?? "";
  if (!secret || !safeEqual(given, secret)) return new Response("Unauthorized", { status: 401 });
  return Response.json({ ok: true, ...(await publishDuePosts(appBase(req.headers))) });
}
