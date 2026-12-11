import { apiBase } from "./test-hooks";

/*
 * Google Gemini image editing, for AI "after the work" previews. Needs GEMINI_API_KEY (from Google AI
 * Studio). GEMINI_IMAGE_MODEL picks the model; the default is Gemini's fast image model.
 */
export const geminiConfigured = () => Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY);
const MODEL = () => process.env.GEMINI_IMAGE_MODEL?.trim() || "gemini-2.5-flash-image";

type Part = { text?: string; inlineData?: { mimeType: string; data: string }; inline_data?: { mime_type: string; data: string } };

/** Edit a photo as described. Returns the new image, or an error a person can read. */
export async function editPhoto(photo: Buffer, mime: string, instructions: string): Promise<{ image: Buffer; mime: string } | { error: string }> {
  const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!key) return { error: "AI previews aren't set up yet (add GEMINI_API_KEY)." };
  const base = apiBase("GEMINI_API_BASE", "https://generativelanguage.googleapis.com");
  let res: Response;
  try {
    res = await fetch(`${base}/v1beta/models/${encodeURIComponent(MODEL())}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: instructions }, { inlineData: { mimeType: mime, data: photo.toString("base64") } }] }],
        generationConfig: { responseModalities: ["IMAGE", "TEXT"] },
      }),
      signal: AbortSignal.timeout(90_000),
    });
  } catch (err) {
    console.error("gemini request failed", err);
    return { error: "Couldn't reach the AI service. Try again in a minute." };
  }
  const json = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: Part[] }; finishReason?: string }[]; error?: { message?: string }; promptFeedback?: { blockReason?: string } } | null;
  if (!res.ok) {
    console.error("gemini error", res.status, json?.error?.message);
    if (res.status === 429) return { error: "The AI service is busy or out of credit. Try again later." };
    if (res.status === 400 || res.status === 403) return { error: `The AI service refused the request: ${json?.error?.message?.slice(0, 160) ?? res.status}` };
    return { error: "The AI service had a problem. Try again." };
  }
  const parts = json?.candidates?.[0]?.content?.parts ?? [];
  for (const p of parts) {
    const d = p.inlineData ?? (p.inline_data && { mimeType: p.inline_data.mime_type, data: p.inline_data.data });
    if (d?.data) return { image: Buffer.from(d.data, "base64"), mime: d.mimeType || "image/png" };
  }
  if (json?.promptFeedback?.blockReason) return { error: "The AI service wouldn't edit this photo. Try another photo or description." };
  const said = parts.map((p) => p.text).filter(Boolean).join(" ").slice(0, 200);
  return { error: said ? `No picture came back: ${said}` : "No picture came back. Try again or describe the work differently." };
}

/** The instructions sent with the photo. */
export function previewInstructions(trade: string, work: string) {
  return [
    `This is a photo of a customer's property taken by a ${trade} company before starting work.`,
    `Edit the photo to show how it will look after this work is professionally completed: ${work}`,
    "Keep the same camera angle, framing, building shape, windows, doors, roof, landscaping, sky and lighting. Only change what the work changes.",
    "Make it photorealistic and believable, like a real photo taken after the job. No text, labels, logos, watermarks or people.",
  ].join("\n");
}
