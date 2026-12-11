import { revalidatePath } from "next/cache";
import { db, schema } from "@/db";
import { requireSession } from "@/lib/session";
import { resolveWork } from "@/lib/field";
import { allow } from "@/lib/rate-limit";
import { editPhoto, geminiConfigured, previewInstructions } from "@/lib/gemini";

export const maxDuration = 120;

/*
 * Make an AI preview: a photo of the customer's home (resized in the browser) and what the work is.
 * Gemini returns the "after" picture; both are saved with the request/job for the quote.
 */
const TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 4 * 1024 * 1024;

export async function POST(req: Request) {
  const s = await requireSession();
  const form = await req.formData();
  const w = await resolveWork(s, String(form.get("work") ?? ""));
  if (!w) return Response.json({ error: "Job not found" }, { status: 404 });
  if (!geminiConfigured()) return Response.json({ error: "AI previews aren't set up yet. Ask the owner to add a Gemini API key." }, { status: 503 });
  const prompt = String(form.get("prompt") ?? "").trim().slice(0, 600);
  if (prompt.length < 4) return Response.json({ error: "Describe the work, e.g. \"siding painted navy blue, trim white\"." }, { status: 400 });
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return Response.json({ error: "Take or choose a photo first." }, { status: 400 });
  if (!TYPES.includes(file.type)) return Response.json({ error: "Use a JPG, PNG or WebP photo" }, { status: 415 });
  if (file.size > MAX_BYTES) return Response.json({ error: "Photo is too large" }, { status: 413 });
  // Each picture costs money: a sensible cap per person.
  if (!(await allow(`ai-preview:${s.user.id}`, 30, 60))) return Response.json({ error: "That's a lot of previews this hour. Try again later." }, { status: 429 });
  const before = Buffer.from(await file.arrayBuffer());
  const r = await editPhoto(before, file.type, previewInstructions(w.business.trade, prompt));
  const [row] = await db
    .insert(schema.workVisuals)
    .values({
      businessId: w.business.id,
      leadId: w.lead?.id ?? null,
      jobId: w.job?.id ?? null,
      prompt,
      beforeMime: file.type,
      before,
      ...("image" in r ? { after: r.image, afterMime: r.mime } : { error: r.error, onQuote: false }),
      createdById: s.user.id,
    })
    .returning({ id: schema.workVisuals.id });
  revalidatePath("/field", "layout");
  revalidatePath(`/b/${w.business.slug}`, "layout");
  return "image" in r ? Response.json({ ok: true, id: row.id }) : Response.json({ error: r.error, id: row.id }, { status: 502 });
}
