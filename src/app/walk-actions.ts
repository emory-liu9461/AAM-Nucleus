"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import { requireBusiness } from "@/lib/session";
import { parseWalkFields } from "@/lib/job-scope";

/** The owner's walkthrough: the questions asked and measured in each area, the quick-pick tasks and the area hint. */
export async function saveWalkSetup(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  if (form.get("reset") === "on") {
    await db.update(schema.businesses).set({ walkSetup: null }).where(eq(schema.businesses.id, b.id));
    revalidatePath(`/b/${slug}`, "layout");
    return { ok: `Back to the ${b.trade.toLowerCase()} walkthrough.` };
  }
  const fields = parseWalkFields(String(form.get("fields") ?? ""));
  if (!fields.length) return { error: "Add at least one question, or tick “Go back to the defaults”." };
  const tasks = String(form.get("tasks") ?? "").split("\n").map((t) => t.trim().slice(0, 120)).filter(Boolean).slice(0, 40);
  const areaHint = String(form.get("areaHint") ?? "").trim().slice(0, 120) || undefined;
  await db.update(schema.businesses).set({ walkSetup: { fields, tasks, areaHint, updatedAt: new Date().toISOString() } }).where(eq(schema.businesses.id, b.id));
  revalidatePath(`/b/${slug}`, "layout");
  return { ok: `Walkthrough saved: ${fields.length} question${fields.length === 1 ? "" : "s"} per area.` };
}
