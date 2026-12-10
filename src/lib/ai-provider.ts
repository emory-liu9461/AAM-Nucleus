/*
 * Which AI writes replies (website chat, texts, email, social captions):
 *   DeepSeek when DEEPSEEK_API_KEY is set (unless AI_PROVIDER=anthropic), otherwise Claude when ANTHROPIC_API_KEY is set.
 */
export type AiProvider = "deepseek" | "anthropic";

export function aiProvider(): AiProvider | null {
  const forced = (process.env.AI_PROVIDER ?? "").toLowerCase();
  if (forced === "anthropic" && process.env.ANTHROPIC_API_KEY) return "anthropic";
  if (forced === "deepseek" && process.env.DEEPSEEK_API_KEY) return "deepseek";
  if (process.env.DEEPSEEK_API_KEY) return "deepseek";
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  return null;
}

export const aiProviderName = (p = aiProvider()) => (p === "deepseek" ? "DeepSeek" : p === "anthropic" ? "Anthropic (Claude)" : "not set up");
