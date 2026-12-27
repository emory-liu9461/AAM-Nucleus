"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import type { MetaSettings } from "@/db/schema";
import { requireBusiness } from "@/lib/session";
import { seal } from "@/lib/secret-box";
import { MetaError, listPages, metaUserToken, saveMetaUserToken, subscribePage } from "@/lib/meta";

const { businesses } = schema;
const why = (e: unknown) => (e instanceof MetaError || e instanceof Error ? e.message : "Facebook didn't answer. Try again.");

/** Save the Meta system user token (shared by every business), after checking it can see Pages. */
export async function saveMetaToken(slug: string, _: FormState, form: FormData): Promise<FormState> {
  await requireBusiness(slug, "manage_business");
  const token = String(form.get("token") ?? "").trim();
  if (token.length < 20) return { error: "Paste the access token from Meta Business settings." };
  try {
    const pages = await listPages(token);
    if (!pages.length) return { error: "That token works but can't see any Facebook Pages. In Meta Business settings → System users, assign your Pages to the system user, then generate a new token." };
    await saveMetaUserToken(token);
    revalidatePath(`/b/${slug}`, "layout");
    return { ok: `Connected. Found ${pages.length} Page${pages.length === 1 ? "" : "s"}; choose this business's below.` };
  } catch (e) {
    return { error: why(e) };
  }
}

/** Choose which Facebook Page (and its Instagram account) belongs to this business. */
export async function connectMetaPage(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const userToken = await metaUserToken();
  if (!userToken) return { error: "Add the Meta access token first." };
  const pageId = String(form.get("pageId") ?? "");
  try {
    const page = (await listPages(userToken)).find((p) => p.id === pageId);
    if (!page) return { error: "Choose a Page." };
    const messages = form.get("messages") === "on";
    const next: MetaSettings = {
      pageId: page.id, pageName: page.name, pageToken: seal(page.token), igUserId: page.igUserId, igUsername: page.igUsername,
      messages, aiReplies: form.get("aiReplies") === "on", connectedAt: new Date().toISOString(),
    };
    let note = "";
    if (messages) {
      try {
        await subscribePage(page.id, page.token);
      } catch (e) {
        note = ` Messages aren't switched on yet: ${why(e)}`;
      }
    }
    await db.update(businesses).set({ metaSettings: next }).where(eq(businesses.id, b.id));
    revalidatePath(`/b/${slug}`, "layout");
    return { ok: `Connected to ${page.name}${page.igUsername ? ` and @${page.igUsername}` : " (no Instagram account is linked to this Page)"}.${note}` };
  } catch (e) {
    return { error: why(e) };
  }
}

export async function disconnectMeta(slug: string) {
  const { business: b } = await requireBusiness(slug, "manage_business");
  await db.update(businesses).set({ metaSettings: null }).where(eq(businesses.id, b.id));
  revalidatePath(`/b/${slug}`, "layout");
}

/** Remove the shared token (every business's Page stays connected until disconnected). */
export async function forgetMetaToken(slug: string) {
  await requireBusiness(slug, "manage_business");
  await saveMetaUserToken(null);
  revalidatePath(`/b/${slug}`, "layout");
}

