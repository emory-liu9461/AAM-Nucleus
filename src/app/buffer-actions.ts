"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import type { BufferSettings } from "@/db/schema";
import { requireBusiness } from "@/lib/session";
import { seal } from "@/lib/secret-box";
import { BufferError, bufferKey, bufferSettings, readBufferAccount } from "@/lib/buffer";
import { planWeek, plannerAvailable } from "@/lib/post-agent";

const { businesses } = schema;
const why = (e: unknown) => (e instanceof BufferError || e instanceof Error ? e.message : "Buffer didn't answer. Try again.");

async function save(id: string, next: BufferSettings | null) {
  await db.update(businesses).set({ bufferSettings: next }).where(eq(businesses.id, id));
}

/** Check a Buffer API key, read the organization and its channels, and save it (sealed). All channels start ticked. */
export async function connectBuffer(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const apiKey = String(form.get("apiKey") ?? "").trim();
  if (apiKey.length < 10) return { error: "Paste the API key from Buffer (publish.buffer.com/settings/api)." };
  try {
    const a = await readBufferAccount(apiKey);
    const old = bufferSettings(b);
    await save(b.id, {
      ...old,
      apiKey: seal(apiKey), organizationId: a.org.id, organizationName: a.org.name, timezone: a.timezone,
      channels: a.channels, channelIds: a.channels.map((c) => c.id), perWeek: old.perWeek ?? 3, connectedAt: new Date().toISOString(),
    });
    revalidatePath(`/b/${slug}`, "layout");
    return { ok: `Connected to ${a.org.name} with ${a.channels.length} channel${a.channels.length === 1 ? "" : "s"}.${a.orgs.length > 1 ? " (That key has more than one organization; the first is used.)" : ""}` };
  } catch (e) {
    return { error: why(e) };
  }
}

/** Which channels get posts, and the weekly planner. Also refreshes the channel list from Buffer. */
export async function saveBufferSettings(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const s = bufferSettings(b);
  const key = bufferKey(b);
  if (!key) return { error: "Connect Buffer first." };
  let channels = s.channels ?? [];
  let note = "";
  try {
    channels = (await readBufferAccount(key, s.organizationId)).channels;
  } catch (e) {
    note = ` (Couldn't refresh the channel list: ${why(e)})`;
  }
  const picked = new Set(form.getAll("channel").map(String));
  const perWeek = Math.min(7, Math.max(1, Math.round(Number(form.get("perWeek")) || 3)));
  await save(b.id, { ...s, channels, channelIds: channels.filter((c) => picked.has(c.id)).map((c) => c.id), weekly: form.get("weekly") === "on", perWeek, filler: form.get("filler") === "on" });
  revalidatePath(`/b/${slug}`, "layout");
  return { ok: `Saved.${note}` };
}

export async function disconnectBuffer(slug: string) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  await save(b.id, null);
  revalidatePath(`/b/${slug}`, "layout");
}

/** Run the Claude post planner now (also runs weekly by itself when switched on). */
export async function planPostsNow(slug: string, _: FormState, _form: FormData): Promise<FormState> {
  const { business: b, user } = await requireBusiness(slug, "manage_social");
  if (!plannerAvailable()) return { error: "The post planner needs Claude: set ANTHROPIC_API_KEY." };
  const r = await planWeek(b, { userId: user.id });
  revalidatePath(`/b/${slug}/social/posts`);
  revalidatePath(`/b/${slug}`, "layout");
  if (!r.ok) return { error: r.error ?? "The planner stopped." };
  return { ok: `${r.drafts} post${r.drafts === 1 ? "" : "s"} drafted for approval, ${r.ideas} video idea${r.ideas === 1 ? "" : "s"} saved in Buffer.` };
}
