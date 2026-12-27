import type { Business, BufferSettings, SocialPost, SocialResult } from "@/db/schema";
import { apiBase } from "@/lib/test-hooks";
import { open } from "@/lib/secret-box";

/*
 * Buffer (social media scheduling) through its remote MCP server, https://mcp.buffer.com/mcp.
 *
 * Each business pastes a Buffer API key (publish.buffer.com/settings/api), stored sealed. Nucleus uses the
 * key in two ways:
 *   - directly, as a small MCP client (this file): read the account and channels when connecting, and put an
 *     approved post in the Buffer queue (upload its photos, then create the post on each chosen channel);
 *   - through Claude (src/lib/post-agent.ts): the Claude API connects to the same MCP server with the key,
 *     so the weekly planner can read what was posted and how it did, and save video ideas to the Ideas board.
 *
 * Env: BUFFER_MCP_URL (tests only, with NUCLEUS_TEST_APIS=1).
 */

export const bufferMcpUrl = () => apiBase("BUFFER_MCP_URL", "https://mcp.buffer.com/mcp");

export class BufferError extends Error {}

export const bufferSettings = (b: Pick<Business, "bufferSettings">): BufferSettings => b.bufferSettings ?? {};
export const bufferKey = (b: Pick<Business, "bufferSettings">) => open(bufferSettings(b).apiKey);
/** Connected and at least one channel chosen: posts can go to Buffer. */
export const bufferReady = (b: Pick<Business, "bufferSettings">) => Boolean(bufferKey(b) && bufferSettings(b).organizationId && bufferSettings(b).channelIds?.length);
export const bufferChannels = (b: Pick<Business, "bufferSettings">) => {
  const s = bufferSettings(b);
  return (s.channels ?? []).filter((c) => s.channelIds?.includes(c.id));
};
export const serviceLabel = (s: string) =>
  ({ instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", googlebusiness: "Google Business", linkedin: "LinkedIn", twitter: "X", threads: "Threads", youtube: "YouTube", pinterest: "Pinterest", bluesky: "Bluesky", mastodon: "Mastodon" })[s] ?? s;

/* ---------------- a minimal MCP client (Streamable HTTP, JSON-RPC) ---------------- */

type RpcResponse = { id?: number; result?: unknown; error?: { message?: string } };

/** Read a JSON-RPC answer that came back as JSON or as a server-sent event stream. */
function parseRpc(text: string, contentType: string, id: number): RpcResponse | null {
  const all: RpcResponse[] = [];
  if (contentType.includes("text/event-stream")) {
    for (const block of text.split(/\r?\n\r?\n/)) {
      const data = block.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n");
      if (!data) continue;
      try {
        all.push(JSON.parse(data));
      } catch {}
    }
  } else if (text.trim()) {
    const v = JSON.parse(text);
    all.push(...(Array.isArray(v) ? v : [v]));
  }
  return all.find((m) => m.id === id) ?? null;
}

export class BufferMcp {
  private session: string | null = null;
  private nextId = 1;
  constructor(private readonly apiKey: string) {}

  private async post(body: object, expectId?: number) {
    const res = await fetch(bufferMcpUrl(), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-06-18",
        ...(this.session ? { "Mcp-Session-Id": this.session } : {}),
      },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(45_000),
    });
    this.session = res.headers.get("mcp-session-id") ?? this.session;
    const text = await res.text();
    if (res.status === 401 || res.status === 403) throw new BufferError("Buffer didn't accept the API key. Make a new one at publish.buffer.com/settings/api and paste it in Social → Connections.");
    if (!res.ok) throw new BufferError(`Buffer returned ${res.status}${text ? `: ${text.slice(0, 200)}` : ""}`);
    if (expectId === undefined) return null;
    const msg = parseRpc(text, res.headers.get("content-type") ?? "", expectId);
    if (!msg) throw new BufferError("Buffer sent an answer Nucleus couldn't read.");
    if (msg.error) throw new BufferError(msg.error.message || "Buffer refused the request.");
    return msg.result;
  }

  private async init() {
    if (this.session !== null) return;
    const id = this.nextId++;
    await this.post({ jsonrpc: "2.0", id, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "nucleus", version: "1.0" } } }, id);
    this.session ??= "";
    await this.post({ jsonrpc: "2.0", method: "notifications/initialized" });
  }

  /** Call a Buffer tool; returns its structured result (or the parsed text). Tool errors throw BufferError. */
  async call<T = Record<string, unknown>>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    await this.init();
    const id = this.nextId++;
    const r = (await this.post({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }, id)) as {
      content?: { type: string; text?: string }[];
      structuredContent?: unknown;
      isError?: boolean;
    };
    const text = (r?.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
    if (r?.isError) throw new BufferError(text.slice(0, 400) || `Buffer couldn't ${name.replace(/_/g, " ")}.`);
    if (r?.structuredContent !== undefined) return r.structuredContent as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      return { text } as T;
    }
  }
}

/* ---------------- connecting ---------------- */

type Org = { organizationId?: string; id?: string; name?: string };
type Channel = { id: string; name?: string; displayName?: string; service: string; isDisconnected?: boolean; status?: string };

const list = <T,>(v: unknown, ...keys: string[]): T[] => {
  if (Array.isArray(v)) return v as T[];
  for (const k of keys) {
    const x = (v as Record<string, unknown> | null)?.[k];
    if (Array.isArray(x)) return x as T[];
  }
  return [];
};

/** Check an API key and read its organizations, timezone and channels (first organization unless one is named). */
export async function readBufferAccount(apiKey: string, organizationId?: string) {
  const mcp = new BufferMcp(apiKey);
  const acct = await mcp.call<{ organizations?: Org[]; timezone?: string; account?: { timezone?: string; organizations?: Org[] } }>("get_account");
  const orgs = list<Org>(acct.organizations ?? acct.account?.organizations).map((o) => ({ id: o.organizationId ?? o.id ?? "", name: o.name ?? "Buffer" })).filter((o) => o.id);
  if (!orgs.length) throw new BufferError("That Buffer account has no organization.");
  const org = orgs.find((o) => o.id === organizationId) ?? orgs[0];
  const ch = await mcp.call("list_channels", { organizationId: org.id });
  const channels = list<Channel>(ch, "channels", "data")
    .filter((c) => c.id && !c.isDisconnected)
    .map((c) => ({ id: c.id, service: c.service, name: c.displayName || c.name || serviceLabel(c.service) }));
  return { orgs, org, timezone: acct.timezone ?? acct.account?.timezone, channels };
}

/* ---------------- sending a post to the queue ---------------- */

const NEEDS_MEDIA = new Set(["instagram", "tiktok", "pinterest", "youtube"]);

/** The create_post arguments Buffer needs for each kind of channel. */
export function postArgs(service: string, text: string, assetIds: string[], when: Date | null) {
  const args: Record<string, unknown> = {
    text,
    schedulingType: "automatic",
    mode: when ? "customScheduled" : "addToQueue",
    ...(when ? { dueAt: when.toISOString().replace(/\.\d{3}Z$/, "Z") } : {}),
    ...(assetIds.length ? { assets: assetIds.map((id) => ({ image: { id } })) } : {}),
  };
  if (service === "facebook") args.metadata = { facebook: { type: "post" } };
  if (service === "instagram") args.metadata = { instagram: { type: "post", shouldShareToFeed: true } };
  if (service === "googlebusiness") args.metadata = { google: { type: "whats_new" } };
  return args;
}

/**
 * Put an approved post in the Buffer queue on every chosen channel (or at its scheduled time).
 * Photos go to Buffer by their public link; channels that need a photo are skipped for text-only posts.
 */
export async function sendToBuffer(b: Business, post: SocialPost, photoUrls: string[]): Promise<SocialResult> {
  const at = new Date().toISOString();
  const key = bufferKey(b);
  const s = bufferSettings(b);
  const channels = bufferChannels(b);
  if (!key || !s.organizationId || !channels.length) return { error: "Buffer isn't connected (Social → Connections).", at };
  const mcp = new BufferMcp(key);
  try {
    const assetIds: string[] = [];
    for (const [i, url] of photoUrls.entries()) {
      const a = await mcp.call<{ id?: string; asset?: { id?: string } }>("upload_asset", { organizationId: s.organizationId, url, name: `photo-${i + 1}.jpg` });
      const id = a.id ?? a.asset?.id;
      if (id) assetIds.push(id);
    }
    const when = post.scheduledAt && post.scheduledAt.getTime() > Date.now() + 60_000 ? post.scheduledAt : null;
    const done: string[] = [];
    const problems: string[] = [];
    let firstId: string | undefined;
    for (const c of channels) {
      if (NEEDS_MEDIA.has(c.service) && !assetIds.length) {
        problems.push(`${c.name}: needs a photo`);
        continue;
      }
      try {
        const r = await mcp.call<{ id?: string; post?: { id?: string } }>("create_post", { channelId: c.id, ...postArgs(c.service, post.caption.trim(), assetIds, when) });
        firstId ??= r.id ?? r.post?.id ?? "queued";
        done.push(c.name);
      } catch (e) {
        problems.push(`${c.name}: ${e instanceof Error ? e.message : "refused"}`);
      }
    }
    if (!done.length) return { error: problems.join("; ") || "Buffer didn't take the post.", at };
    // Handed to Buffer: it publishes from its queue (or at the chosen time), so Nucleus doesn't wait for it.
    return { id: firstId, url: "https://publish.buffer.com", at, note: `${when ? "Scheduled" : "Queued"} on ${done.join(", ")}${problems.length ? `. Skipped ${problems.join("; ")}` : ""}` };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't reach Buffer.", at };
  }
}
