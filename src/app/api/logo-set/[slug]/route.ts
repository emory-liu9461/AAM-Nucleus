import { requireBusiness } from "@/lib/session";
import { logoSet } from "@/lib/logo-set";

/* Download a business's logo set (SVG + PNG profile picture, banners, logos) as a ZIP. Signed-in team only. */
export const maxDuration = 60;

export async function GET(_: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { business: b } = await requireBusiness(slug);
  const set = await logoSet(b);
  if (!set) return new Response("This business doesn't have an Arcus logo. Pick one in Social → Edit website content.", { status: 404 });
  return new Response(new Uint8Array(set.zip), {
    headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${set.name}"`, "Cache-Control": "private, no-store" },
  });
}
