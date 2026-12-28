import { safeEqual } from "@/lib/auth";
import { publishDuePosts } from "@/lib/social-posts";
import { appBase } from "@/lib/twilio";
import { escalateWaitingLeads } from "@/lib/speed";
import { sendMorningBriefs } from "@/lib/flow-daily";

/*
 * Publishes scheduled social posts that are due (Instagram can't be scheduled through its API), and
 * sends the "still no reply" alert for new leads nobody has answered, and the morning brief from 6 a.m.
 * Runs with the daily cron; for exact times, call it every 5–15 minutes from a free scheduler
 * (e.g. cron-job.org) with the header "Authorization: Bearer <CRON_SECRET>".
 */
export const maxDuration = 300;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const given = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? new URL(req.url).searchParams.get("key") ?? "";
  if (!secret || !safeEqual(given, secret)) return new Response("Unauthorized", { status: 401 });
  const speed = await escalateWaitingLeads({ force: true }).catch((e) => ({ error: String(e) }));
  // The owner's morning brief goes out on the first run after 6 a.m. their time.
  const brief = await sendMorningBriefs().catch((e) => String(e));
  return Response.json({ ok: true, speed, brief, ...(await publishDuePosts(appBase(req.headers))) });
}
