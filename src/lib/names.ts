import { eq } from "drizzle-orm";
import { db, schema } from "@/db";

/*
 * Addressing customers properly. Someone who texts or calls in is saved with their phone number
 * as their name until we learn it, and their request gets a placeholder title ("Text message").
 * Neither should ever reach the customer: "Hi (647) 786-8803 ... for Text message".
 */

/** Request titles Nucleus makes up when it doesn't know what the job is yet. */
export const PLACEHOLDER_TITLES = ["Text message", "Missed call", "Phone call", "Email", "WhatsApp message", "Facebook message", "Instagram message", "Website chat", "Customer", "Project"];

/**
 * The name a job gets until someone says what it is: "Painting job", "Cleaning job",
 * "Contracting job" (from "General Contracting"), "Landscaping job".
 */
export function defaultJobName(trade: string | null | undefined) {
  const words = (trade ?? "")
    .replace(/[.,]/g, " ")
    .replace(/&/g, " and ")
    .split(/\s+/)
    .filter((w) => w && !/^(general|services?|company|co|inc|ltd|llc)$/i.test(w))
    .map((w, i) => (/^[A-Z]{2,}$/.test(w) ? w : i ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase()));
  while (words.length && /^and$/i.test(words[words.length - 1])) words.pop();
  return words.length ? `${words.join(" ")} job` : "Project";
}

/** A placeholder, or the trade default we gave it: something a real job name may replace. */
export const isGenericTitle = (t: string | null | undefined, trade: string | null | undefined) =>
  isPlaceholderTitle(t) || t!.trim() === defaultJobName(trade);

export const isPlaceholderTitle = (t: string | null | undefined) => !t || PLACEHOLDER_TITLES.includes(t.trim());

/** A real name, or "" for a phone number, email address or other placeholder saved as a name. */
export function realName(s: string | null | undefined) {
  const t = (s ?? "").trim();
  if (!t || !/\p{L}/u.test(t) || /\d{3}/.test(t) || t.includes("@") || /^(customer|unknown|n\/a)$/i.test(t)) return "";
  return t;
}

/** What to call them in a message: their first name, or "there" ("Hi there"). */
export const greetingName = (c: { firstName?: string | null } | null | undefined) => realName(c?.firstName) || "there";

/** Full name if we know it, else "". */
export const fullName = (c: { firstName?: string | null; lastName?: string | null } | null | undefined) =>
  [realName(c?.firstName), realName(c?.lastName)].filter(Boolean).join(" ");

export const needsName = (c: { firstName?: string | null } | null | undefined) => !realName(c?.firstName);

/**
 * The job as the customer should read it: the project title without our internal " – Smith"
 * suffix, or "" when the title is only a placeholder.
 */
export function customerJobTitle(name: string | null | undefined) {
  const title = (name ?? "").split(" – ")[0].trim();
  return isPlaceholderTitle(title) ? "" : title;
}

/**
 * Forms that send something to a customer with no name on file ask for it ("firstName",
 * "lastName"). Saves it on the contact and returns the updated first name ("" if none given).
 */
export async function takeName(contactId: string, form: FormData) {
  const first = String(form.get("firstName") ?? "").trim().slice(0, 80);
  const last = String(form.get("lastName") ?? "").trim().slice(0, 80);
  if (!realName(first)) return "";
  await db.update(schema.contacts).set({ firstName: first, ...(realName(last) ? { lastName: last } : {}) }).where(eq(schema.contacts.id, contactId));
  return first;
}

/** A title to show the customer: the real one, or the trade default ("Painting job") instead of a placeholder. */
export const shownTitle = (title: string | null | undefined, trade: string) => (isPlaceholderTitle(title) ? defaultJobName(trade) : title!.trim());

/** The job's name as the customer reads it: "Kitchen repaint", or "Painting job" if it has none. */
export const jobLabel = (name: string | null | undefined, trade: string) => customerJobTitle(name) || defaultJobName(trade);
