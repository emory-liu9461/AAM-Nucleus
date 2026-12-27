import Anthropic from "@anthropic-ai/sdk";
import { aiProvider } from "@/lib/ai-provider";
import { deepseekTurn } from "@/lib/deepseek";

let client: Anthropic | null = null;
const anthropic = () => (client ??= new Anthropic({ maxRetries: 2, timeout: 90_000 }));

/** One-shot writing with whichever AI is set up (DeepSeek or Claude). Null when none is set up or it fails. */
export async function aiWrite(system: string, user: string, opts: { maxTokens?: number; temperature?: number } = {}): Promise<string | null> {
  const provider = aiProvider();
  if (!provider) return null;
  try {
    if (provider === "deepseek") {
      const r = await deepseekTurn({ system, messages: [{ role: "user", content: user }], maxTokens: opts.maxTokens ?? 1500, temperature: opts.temperature ?? 0.6 });
      return r.text?.trim() || null;
    }
    const r = await anthropic().beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: Math.max(2000, (opts.maxTokens ?? 1500) * 2),
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system,
      messages: [{ role: "user", content: user }],
    });
    if (r.stop_reason === "refusal") return null;
    return r.content.map((c) => (c.type === "text" ? c.text : "")).join("").trim() || null;
  } catch (e) {
    console.error("aiWrite failed", e);
    return null;
  }
}

/** Pull the first JSON object out of a model reply (it may wrap it in ```json fences). */
export function parseJsonReply<T>(text: string | null): T | null {
  if (!text) return null;
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]) as T; } catch { return null; }
}
