import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, User } from "@/db/schema";
import { resolveWork } from "./field";

/* Walkthrough photos and the quote video for a request (see schema.leadMedia). */

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"];
export const PHOTO_MAX = 3 * 1024 * 1024;
export const VIDEO_MAX = 4 * 1024 * 1024; // what a request can carry on Vercel; the recorder keeps 60 s under it

/** Media this person may change (it belongs to work they can open). */
export async function mediaFor(s: { user: User; businesses: Business[] }, id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const [m] = await db.select({ id: schema.leadMedia.id, leadId: schema.leadMedia.leadId, businessId: schema.leadMedia.businessId }).from(schema.leadMedia).where(eq(schema.leadMedia.id, id));
  if (!m) return null;
  const w = await resolveWork(s, m.leadId);
  return w && w.business.id === m.businessId ? { m, w } : null;
}

/** A request's photos and videos, newest first, without the bytes. */
export async function mediaList(leadId: string | null | undefined, opts: { onQuote?: boolean } = {}) {
  if (!leadId) return [];
  return db
    .select({ id: schema.leadMedia.id, kind: schema.leadMedia.kind, caption: schema.leadMedia.caption, mime: schema.leadMedia.mime, url: schema.leadMedia.url, onQuote: schema.leadMedia.onQuote, createdAt: schema.leadMedia.createdAt })
    .from(schema.leadMedia)
    .where(and(eq(schema.leadMedia.leadId, leadId), opts.onQuote ? eq(schema.leadMedia.onQuote, true) : undefined))
    .orderBy(desc(schema.leadMedia.createdAt));
}
export type MediaItem = Awaited<ReturnType<typeof mediaList>>[number];

/** YouTube, Vimeo or Loom link → an embeddable player URL (null if it isn't one of those). */
export function embedUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const h = u.hostname.replace(/^www\.|^m\./, "");
  const id = (re: RegExp, s: string) => s.match(re)?.[1];
  if (h === "youtu.be") { const v = id(/^\/([\w-]{6,20})/, u.pathname); return v ? `https://www.youtube-nocookie.com/embed/${v}` : null; }
  if (h === "youtube.com") {
    const v = u.searchParams.get("v") ?? id(/^\/(?:shorts|embed|live)\/([\w-]{6,20})/, u.pathname);
    return v && /^[\w-]{6,20}$/.test(v) ? `https://www.youtube-nocookie.com/embed/${v}` : null;
  }
  if (h === "vimeo.com") { const v = id(/^\/(\d{5,12})/, u.pathname); return v ? `https://player.vimeo.com/video/${v}` : null; }
  if (h === "loom.com") { const v = id(/^\/(?:share|embed)\/([0-9a-f]{20,40})/, u.pathname); return v ? `https://www.loom.com/embed/${v}` : null; }
  return null;
}

/** Serve stored bytes with Range support (Safari won't play a video without it). */
export function serveBytes(req: Request, data: Buffer, mime: string, cache = "private, max-age=3600") {
  const size = data.length;
  const base = { "Content-Type": mime, "Cache-Control": cache, "Accept-Ranges": "bytes", "X-Content-Type-Options": "nosniff" };
  const range = req.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  if (range) {
    let start = range[1] ? Number(range[1]) : size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : size - 1;
    if (!range[1]) end = size - 1;
    start = Math.max(0, start); end = Math.min(size - 1, end);
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { ...base, "Content-Range": `bytes */${size}` } });
    return new Response(new Uint8Array(data.subarray(start, end + 1)), { status: 206, headers: { ...base, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) } });
  }
  return new Response(new Uint8Array(data), { headers: { ...base, "Content-Length": String(size) } });
}
