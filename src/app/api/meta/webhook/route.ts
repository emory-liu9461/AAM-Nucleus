import { safeEqual } from "@/lib/auth";
import { verifyMetaSignature } from "@/lib/meta";
import { businessForMeta, handleMetaMessage, type MetaChannel } from "@/lib/meta-inbox";

/*
 * Facebook Messenger + Instagram messages (Meta app → Webhooks: Page "messages" and Instagram "messages").
 * GET is Meta's one-time check of META_VERIFY_TOKEN; POST is signed with META_APP_SECRET.
 */
export const maxDuration = 60;

export async function GET(req: Request) {
  const u = new URL(req.url).searchParams;
  const token = process.env.META_VERIFY_TOKEN;
  if (u.get("hub.mode") === "subscribe" && token && safeEqual(u.get("hub.verify_token") ?? "", token)) return new Response(u.get("hub.challenge") ?? "", { status: 200 });
  return new Response("Forbidden", { status: 403 });
}

type Messaging = {
  sender?: { id?: string };
  recipient?: { id?: string };
  message?: { mid?: string; text?: string; is_echo?: boolean; is_deleted?: boolean; attachments?: { type?: string }[] };
};

export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"))) return new Response("Bad signature", { status: 401 });
  let body: { object?: string; entry?: { id?: string; messaging?: Messaging[] }[] };
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  const channel: MetaChannel | null = body.object === "page" ? "messenger" : body.object === "instagram" ? "instagram" : null;
  if (!channel) return new Response("ok");
  for (const entry of body.entry ?? []) {
    if (!entry.id) continue;
    const b = await businessForMeta(channel, entry.id);
    if (!b) continue;
    for (const ev of entry.messaging ?? []) {
      const m = ev.message;
      const from = ev.sender?.id;
      // Skip our own replies echoed back, deleted messages, and messages from the Page itself.
      if (!m || m.is_echo || m.is_deleted || !from || from === entry.id) continue;
      const kinds = (m.attachments ?? []).map((a) => a.type ?? "file");
      const text = (m.text ?? "").trim() || (kinds.length ? `[Sent ${kinds.map((k) => (k === "image" ? "a photo" : k === "video" ? "a video" : k === "audio" ? "a voice message" : "an attachment")).join(", ")}]` : "");
      if (!text) continue;
      try {
        await handleMetaMessage(b, channel, from, text, m.mid ?? null);
      } catch (e) {
        console.error("meta message failed", e);
      }
    }
  }
  return new Response("ok");
}
