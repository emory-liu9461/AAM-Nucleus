import { apiBase } from "@/lib/test-hooks";

/*
 * DeepSeek (OpenAI-compatible chat completions API), used for AI replies when DEEPSEEK_API_KEY is set.
 *   Env: DEEPSEEK_API_KEY, optional DEEPSEEK_MODEL (default "deepseek-chat").
 * Conversations are still stored in Nucleus in one format (the one the Claude path uses), so switching
 * provider later keeps every existing conversation readable; this file translates to and from it.
 */

export const deepseekConfigured = () => Boolean(process.env.DEEPSEEK_API_KEY);
const MODEL = () => process.env.DEEPSEEK_MODEL || "deepseek-chat";

type Block = { type: string; text?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: unknown; is_error?: boolean };
type StoredMsg = { role: "user" | "assistant"; content: string | Block[] };
type OaiMsg =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type ToolDef = { name: string; description?: string; input_schema: Record<string, unknown> };

/** Stored conversation -> DeepSeek messages. */
function toOpenAI(system: string, messages: StoredMsg[]): OaiMsg[] {
  const out: OaiMsg[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (typeof m.content === "string") {
      out.push(m.role === "user" ? { role: "user", content: m.content } : { role: "assistant", content: m.content });
      continue;
    }
    if (m.role === "assistant") {
      const text = m.content.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n").trim();
      const calls = m.content.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id!, type: "function" as const, function: { name: b.name!, arguments: JSON.stringify(b.input ?? {}) } }));
      out.push({ role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
    } else {
      for (const b of m.content) {
        if (b.type === "tool_result") {
          const c = typeof b.content === "string" ? b.content : JSON.stringify(b.content ?? "");
          out.push({ role: "tool", tool_call_id: b.tool_use_id!, content: b.is_error ? `ERROR: ${c}` : c });
        } else if (b.type === "text" && b.text) out.push({ role: "user", content: b.text });
      }
    }
  }
  return out;
}

export class DeepSeekError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/**
 * One DeepSeek request. Returns the assistant's reply in the stored format (text and tool_use blocks)
 * and whether it wants tools run.
 */
export async function deepseekTurn(opts: { system: string; messages: StoredMsg[]; tools?: ToolDef[]; maxTokens?: number; temperature?: number }) {
  const res = await fetch(`${apiBase("DEEPSEEK_API_BASE", "https://api.deepseek.com")}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY ?? ""}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODEL(),
      messages: toOpenAI(opts.system, opts.messages),
      max_tokens: opts.maxTokens ?? 1500,
      temperature: opts.temperature ?? 0.6,
      ...(opts.tools?.length
        ? { tools: opts.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description ?? "", parameters: t.input_schema } })), tool_choice: "auto" }
        : {}),
    }),
    signal: AbortSignal.timeout(45_000),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => ({}))) as {
    error?: { message?: string };
    choices?: { finish_reason?: string; message?: { content?: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] } }[];
  };
  if (!res.ok) throw new DeepSeekError(json.error?.message ?? `DeepSeek returned ${res.status}`, res.status);
  const msg = json.choices?.[0]?.message ?? {};
  const blocks: Block[] = [];
  if (msg.content?.trim()) blocks.push({ type: "text", text: msg.content.trim() });
  for (const c of msg.tool_calls ?? []) {
    let input: unknown = {};
    try {
      input = JSON.parse(c.function.arguments || "{}");
    } catch {
      input = {};
    }
    blocks.push({ type: "tool_use", id: c.id, name: c.function.name, input });
  }
  const toolCalls = blocks.filter((b) => b.type === "tool_use");
  return { content: blocks, text: msg.content?.trim() ?? "", toolCalls, wantsTools: toolCalls.length > 0 };
}
