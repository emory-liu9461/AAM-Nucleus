import { eq } from "drizzle-orm";
import { db, schema } from "@/db";

/** The website project's address (set on the Social tab, or SITE_PREVIEW_URL as a fallback). */
export async function websiteBaseUrl(): Promise<string | null> {
  const [row] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, "website_url"));
  const v = row?.value || process.env.SITE_PREVIEW_URL || "";
  return v ? v.replace(/\/+$/, "") : null;
}

/** "aam-nucleus-site.vercel.app/services?x" -> "https://aam-nucleus-site.vercel.app" */
export function normalizeSiteUrl(input: string | null | undefined) {
  if (!input?.trim()) return null;
  try {
    const v = input.trim();
    // Real sites use https; a local dev address (localhost) runs on plain http.
    const u = new URL(/^https?:\/\//i.test(v) ? v : `${/^(localhost|127\.0\.0\.1)(:|\/|$)/i.test(v) ? "http" : "https"}://${v}`);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes(".") && u.hostname !== "localhost") return null;
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

/** An email Postmark passed on that matched no business's address (kept so the owner can see why it didn't arrive). */
export type UnmatchedEmail = { at: string; to: string[]; from: string; subject: string; preview: string };
const UNMATCHED_KEY = "email_unmatched";

export async function noteUnmatchedEmail(e: Omit<UnmatchedEmail, "at">) {
  const list = [{ ...e, at: new Date().toISOString() }, ...(await unmatchedEmails())].slice(0, 5);
  const value = JSON.stringify(list);
  await db.insert(schema.appSettings).values({ key: UNMATCHED_KEY, value }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value, updatedAt: new Date() } });
}

/** Per business: emails kept out of Leads because they aren't from customers (logins, codes, newsletters, blocked). */
export type FilteredEmail = { at: string; from: string; subject: string; why: string };
const filteredKey = (businessId: string) => `email_filtered:${businessId}`;

export async function noteFilteredEmail(businessId: string, e: Omit<FilteredEmail, "at">) {
  const list = [{ ...e, at: new Date().toISOString() }, ...(await filteredEmails(businessId))].slice(0, 15);
  const value = JSON.stringify(list);
  await db.insert(schema.appSettings).values({ key: filteredKey(businessId), value }).onConflictDoUpdate({ target: schema.appSettings.key, set: { value, updatedAt: new Date() } });
}

export async function filteredEmails(businessId: string): Promise<FilteredEmail[]> {
  const [row] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, filteredKey(businessId)));
  try {
    return row ? (JSON.parse(row.value) as FilteredEmail[]) : [];
  } catch {
    return [];
  }
}

export async function unmatchedEmails(): Promise<UnmatchedEmail[]> {
  const [row] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, UNMATCHED_KEY));
  try {
    return row ? (JSON.parse(row.value) as UnmatchedEmail[]) : [];
  } catch {
    return [];
  }
}
