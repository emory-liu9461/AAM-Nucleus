import { nucleusUrl } from "@/lib/site";

/*
 * Project photos, served from the website's own address. The photo comes from Nucleus here, on the
 * server, so it works in browser-side components too (they can't read NUCLEUS_URL) and the images
 * sit on the business's own domain. Photos never change, so browsers and Vercel cache them a year.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found", { status: 404 });
  const w = new URL(req.url).searchParams.get("w");
  const q = w === "480" || w === "960" ? `?w=${w}` : "";
  const res = await fetch(`${nucleusUrl()}/api/public/photos/${id}${q}`, { next: { revalidate: 31536000 } }).catch(() => null);
  if (!res?.ok || !res.body) return new Response("Not found", { status: res?.status === 404 ? 404 : 502 });
  return new Response(res.body, {
    headers: {
      "Content-Type": res.headers.get("content-type") ?? "image/jpeg",
      "Cache-Control": "public, max-age=31536000, s-maxage=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
