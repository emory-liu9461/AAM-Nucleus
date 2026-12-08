import { apiBase } from "@/lib/test-hooks";
import { createHmac, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, MetaSettings } from "@/db/schema";
import { open, seal } from "@/lib/secret-box";

/*
 * Facebook Pages + Instagram (Meta Graph API): publishing posts and Messenger/Instagram messages.
 *
 * Connection: a token from a Meta "system user" in the business portfolio (Business settings → Users →
 * System users → Generate token) with pages_show_list, pages_manage_posts, pages_read_engagement,
 * pages_manage_metadata, pages_messaging, instagram_basic, instagram_content_publish and
 * instagram_manage_messages. Nucleus lists that user's Pages, and each business keeps the token for
 * its own Page (encrypted). Page tokens from a system user don't expire.
 *
 * Env: META_APP_SECRET (checks webhook signatures), META_VERIFY_TOKEN (webhook setup),
 * META_GRAPH_VERSION (default below), META_API_BASE (tests only).
 */

const VERSION = () => process.env.META_GRAPH_VERSION || "v24.0";
const BASE = () => apiBase("META_API_BASE", "https://graph.facebook.com");

export class MetaError extends Error {
  constructor(message: string, readonly code?: number, readonly subcode?: number) {
    super(message);
  }
}

type Params = Record<string, string | number | boolean | undefined | null>;

export async function graph<T = Record<string, unknown>>(path: string, token: string, opts: { method?: "GET" | "POST" | "DELETE"; params?: Params } = {}): Promise<T> {
  const method = opts.method ?? "GET";
  const url = new URL(`${BASE()}/${VERSION()}/${path.replace(/^\//, "")}`);
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(opts.params ?? {})) {
    if (v === undefined || v === null) continue;
    if (method === "GET") url.searchParams.set(k, String(v));
    else body.set(k, String(v));
  }
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(method === "GET" ? {} : { "Content-Type": "application/x-www-form-urlencoded" }) },
    body: method === "GET" ? undefined : body,
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number; error_subcode?: number; error_user_msg?: string } } & T;
  if (!res.ok || json.error) {
    const e = json.error ?? {};
    throw new MetaError(friendly(e.error_user_msg || e.message || `Facebook returned ${res.status}`, e.code, e.error_subcode), e.code, e.error_subcode);
  }
  return json;
}

function friendly(msg: string, code?: number, sub?: number) {
  if (code === 190) return "The Facebook connection has expired or was removed. Reconnect it in Settings → Facebook & Instagram.";
  if (code === 10 && sub === 2018278) return "Facebook only allows replies within 24 hours of the customer's last message. Call or text them instead.";
  if (code === 200 || code === 10) return `Facebook didn't allow this (missing permission): ${msg}`;
  if (code === 9004 || /media/i.test(msg) && /download|fetch/i.test(msg)) return `Facebook couldn't download the photo: ${msg}`;
  return msg;
}

export type PageOption = { id: string; name: string; token: string; igUserId?: string; igUsername?: string };

/** The Pages a (system) user token can manage, with their linked Instagram accounts. */
export async function listPages(userToken: string): Promise<PageOption[]> {
  const r = await graph<{ data?: { id: string; name: string; access_token: string; instagram_business_account?: { id: string; username?: string } }[] }>("me/accounts", userToken, {
    params: { fields: "id,name,access_token,instagram_business_account{id,username}", limit: 100 },
  });
  return (r.data ?? []).map((p) => ({ id: p.id, name: p.name, token: p.access_token, igUserId: p.instagram_business_account?.id, igUsername: p.instagram_business_account?.username }));
}

/* The system user token is shared by all businesses (one Meta business portfolio), stored encrypted. */
const TOKEN_KEY = "meta_system_token";
export async function metaUserToken() {
  const [r] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, TOKEN_KEY));
  return open(r?.value);
}
export async function saveMetaUserToken(token: string | null) {
  if (!token) return db.delete(schema.appSettings).where(eq(schema.appSettings.key, TOKEN_KEY));
  const value = seal(token);
  await db.insert(schema.appSettings).values({ key: TOKEN_KEY, value }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value, updatedAt: new Date() } });
}

export const metaSettings = (b: Pick<Business, "metaSettings">): MetaSettings => b.metaSettings ?? {};
export const pageToken = (b: Pick<Business, "metaSettings">) => open(metaSettings(b).pageToken);
export const metaConnected = (b: Pick<Business, "metaSettings">) => Boolean(metaSettings(b).pageId && pageToken(b));

/* ---------------- publishing ---------------- */

/**
 * Facebook: photos are uploaded unpublished, then attached to one Page post. With a time, Facebook
 * publishes it itself (10 minutes to 30 days ahead).
 */
export async function publishFacebook(b: Business, caption: string, photoUrls: string[], at?: Date | null) {
  const s = metaSettings(b);
  const token = pageToken(b);
  if (!s.pageId || !token) throw new MetaError("Facebook isn't connected for this business.");
  const scheduled = Boolean(at && at.getTime() > Date.now() + 9 * 60_000);
  const media: string[] = [];
  for (const url of photoUrls.slice(0, 10)) {
    const p = await graph<{ id: string }>(`${s.pageId}/photos`, token, { method: "POST", params: { url, published: false, temporary: scheduled ? true : undefined } });
    media.push(p.id);
  }
  const params: Params = { message: caption };
  media.forEach((id, i) => (params[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id })));
  if (scheduled) {
    params.published = false;
    params.scheduled_publish_time = Math.floor(at!.getTime() / 1000);
  }
  const post = await graph<{ id: string }>(`${s.pageId}/feed`, token, { method: "POST", params });
  return { id: post.id, url: `https://www.facebook.com/${post.id}`, scheduled };
}

/** Instagram: one photo or a carousel (2–10). Instagram needs a photo and publishes right away. */
export async function publishInstagram(b: Business, caption: string, photoUrls: string[]) {
  const s = metaSettings(b);
  const token = pageToken(b);
  if (!s.igUserId || !token) throw new MetaError("No Instagram account is linked to this business's Facebook Page.");
  if (!photoUrls.length) throw new MetaError("Instagram posts need at least one photo.");
  let creation: string;
  if (photoUrls.length === 1) {
    creation = (await graph<{ id: string }>(`${s.igUserId}/media`, token, { method: "POST", params: { image_url: photoUrls[0], caption } })).id;
  } else {
    const children: string[] = [];
    for (const url of photoUrls.slice(0, 10)) {
      children.push((await graph<{ id: string }>(`${s.igUserId}/media`, token, { method: "POST", params: { image_url: url, is_carousel_item: true } })).id);
    }
    creation = (await graph<{ id: string }>(`${s.igUserId}/media`, token, { method: "POST", params: { media_type: "CAROUSEL", children: children.join(","), caption } })).id;
  }
  // Wait (briefly) for Instagram to finish fetching the photos.
  for (let i = 0; i < 10; i++) {
    const st = await graph<{ status_code?: string }>(creation, token, { params: { fields: "status_code" } }).catch(() => ({ status_code: undefined }));
    if (!st.status_code || st.status_code === "FINISHED") break;
    if (st.status_code === "ERROR" || st.status_code === "EXPIRED") throw new MetaError("Instagram couldn't process the photo (use a JPEG under 8 MB).");
    await new Promise((r) => setTimeout(r, 1500));
  }
  const media = await graph<{ id: string }>(`${s.igUserId}/media_publish`, token, { method: "POST", params: { creation_id: creation } });
  const link = await graph<{ permalink?: string }>(media.id, token, { params: { fields: "permalink" } }).catch(() => ({ permalink: undefined }));
  return { id: media.id, url: link.permalink ?? `https://www.instagram.com/${s.igUsername ?? ""}` };
}

/* ---------------- messages ---------------- */

/** Reply to someone who messaged the Page on Messenger or the Instagram account. */
export async function sendMetaMessage(b: Business, recipientId: string, text: string) {
  const s = metaSettings(b);
  const token = pageToken(b);
  if (!s.pageId || !token) throw new MetaError("Facebook isn't connected for this business.");
  const r = await graph<{ message_id?: string }>(`${s.pageId}/messages`, token, {
    method: "POST",
    params: { recipient: JSON.stringify({ id: recipientId }), messaging_type: "RESPONSE", message: JSON.stringify({ text: text.slice(0, 1900) }) },
  });
  return r.message_id ?? null;
}

/** Their name, when Facebook shares it. */
export async function metaProfile(b: Business, channel: "messenger" | "instagram", id: string): Promise<{ first: string; last: string; username?: string }> {
  const token = pageToken(b);
  if (!token) return { first: "", last: "" };
  try {
    if (channel === "messenger") {
      const p = await graph<{ first_name?: string; last_name?: string }>(id, token, { params: { fields: "first_name,last_name" } });
      return { first: p.first_name ?? "", last: p.last_name ?? "" };
    }
    const p = await graph<{ name?: string; username?: string }>(id, token, { params: { fields: "name,username" } });
    const [first, ...rest] = (p.name ?? "").trim().split(/\s+/);
    return { first: first || (p.username ? `@${p.username}` : ""), last: rest.join(" "), username: p.username };
  } catch {
    return { first: "", last: "" };
  }
}

/** Ask Facebook to send this Page's messages to our webhook. */
export async function subscribePage(pageId: string, token: string) {
  await graph(`${pageId}/subscribed_apps`, token, { method: "POST", params: { subscribed_fields: "messages" } });
}

/** Facebook signs each webhook with the app secret: "sha256=<hex HMAC of the raw body>". */
export function verifyMetaSignature(raw: string, header: string | null) {
  const secret = process.env.META_APP_SECRET;
  if (!secret || !header?.startsWith("sha256=")) return false;
  const want = Buffer.from(createHmac("sha256", secret).update(raw).digest("hex"));
  const got = Buffer.from(header.slice(7));
  return want.length === got.length && timingSafeEqual(want, got);
}
