"use server";

import { revalidatePath } from "next/cache";
import { sendReviewRequest } from "@/lib/reviews";
import { pastCustomersToAsk } from "@/lib/review-catchup";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { FormState } from "@/app/auth-actions";
import type { MarketingSettings } from "@/db/schema";
import { requireBusiness } from "@/lib/session";
import { AUTOMATIONS, DEFAULT_FOLLOW_UPS, DEFAULT_REVIVE, DEFAULT_REFERRAL_NUDGE, defaultWinback } from "@/lib/marketing";

/** Social → Marketing: which automations run, and their messages. */
export async function saveMarketingSettings(slug: string, _: FormState, form: FormData): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const was = b.marketingSettings ?? {};
  const text = (k: string, fallback: string, max = 600) => {
    const v = String(form.get(k) ?? "").replace(/\r\n/g, "\n").trim().slice(0, max);
    return v && v !== fallback ? v : undefined;
  };
  const next: MarketingSettings = {
    ...was,
    ...Object.fromEntries(AUTOMATIONS.map((a) => [a.key, form.get(a.key) === "on"])),
    referralMessage: text("referralMessage", DEFAULT_REFERRAL_NUDGE),
    winbackMessage: text("winbackMessage", defaultWinback(b.trade)),
    reviveMessage: text("reviveMessage", DEFAULT_REVIVE),
    followUpMessages: [0, 1, 2].map((i) => text(`followUp${i}`, DEFAULT_FOLLOW_UPS[i], 1200)) as MarketingSettings["followUpMessages"],
    // Only what happens from now on is followed up.
    since: was.since ?? new Date().toISOString(),
  };
  await db.update(schema.businesses).set({ marketingSettings: next }).where(eq(schema.businesses.id, b.id));
  revalidatePath(`/b/${slug}`, "layout");
  const on = AUTOMATIONS.filter((a) => next[a.key]).map((a) => a.title.toLowerCase());
  return { ok: on.length ? `Saved. Running daily: ${on.join(", ")}.` : "Saved. The marketing autopilot is off." };
}

/** One tap: review requests to recent past customers who were never asked (Google ranks steady new reviews). */
export async function askPastCustomers(slug: string, _: FormState): Promise<FormState> {
  const { business: b } = await requireBusiness(slug, "manage_business");
  const list = await pastCustomersToAsk(b.id);
  if (!list.length) return { ok: "Everyone from the last 12 months has already been asked. 👍" };
  let sent = 0;
  const errors = new Set<string>();
  for (const jobId of list.slice(0, 25)) {
    const r = await sendReviewRequest(b, jobId, { force: true });
    if ("error" in r && r.error) errors.add(r.error);
    else sent++;
  }
  revalidatePath(`/b/${slug}/social/marketing`);
  if (!sent) return { error: [...errors][0] ?? "Nothing was sent." };
  return { ok: `Sent ${sent} review request${sent === 1 ? "" : "s"}.${list.length > 25 ? ` ${list.length - 25} more next time (25 at a time).` : ""}` };
}
