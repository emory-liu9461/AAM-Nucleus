import { requireSession } from "@/lib/session";
import { visualFor } from "@/lib/visuals";

/** The before photo or the AI after picture, for people who can open that work. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string; which: string }> }) {
  const { id, which } = await params;
  const s = await requireSession();
  const r = await visualFor(s, id);
  const data = which === "before" ? r?.v.before : which === "after" ? r?.v.after : null;
  if (!r || !data) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(data), { headers: { "Content-Type": (which === "before" ? r.v.beforeMime : r.v.afterMime) ?? "image/jpeg", "Cache-Control": "private, max-age=86400" } });
}
