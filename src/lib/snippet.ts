/*
 * Google search snippet rules (the home page <title> and meta description), shared by the
 * generator, the optimizer check and the live preview.
 *  - Title: 30–60 characters (Google cuts longer ones), names the main service and the city.
 *  - Description: 120–160 characters, names the city, ends with a call to action.
 */

export const TITLE_MAX = 60;
export const TITLE_MIN = 30;
export const DESC_MIN = 120;
export const DESC_MAX = 160;

const CTA = /\b(call|text|book|get|request|contact|schedule|free (quote|estimate)|quote)\b/i;

export const cityWordOf = (city: string | null | undefined) => (city || "").split(",")[0].trim().toLowerCase();

/** What's wrong with a title + description; empty when both meet the rules. */
export function snippetProblems(title: string, desc: string, opts: { city?: string | null; service?: string | null }): string[] {
  const out: string[] = [];
  const t = title.trim();
  const d = desc.trim();
  const city = cityWordOf(opts.city);
  const svc = (opts.service || "").toLowerCase().split(/\s+/).filter((w) => w.length > 3);
  if (t.length > TITLE_MAX) out.push(`Title is ${t.length} characters; Google cuts it after ${TITLE_MAX}.`);
  if (t.length < TITLE_MIN) out.push(`Title is ${t.length} characters; use at least ${TITLE_MIN}.`);
  if (city && !t.toLowerCase().includes(city)) out.push("Title doesn't name your city.");
  if (svc.length && !svc.some((w) => t.toLowerCase().includes(w.replace(/s$/, "")))) out.push("Title doesn't name your main service.");
  if (d.length > DESC_MAX) out.push(`Description is ${d.length} characters; Google cuts it after ${DESC_MAX}.`);
  if (d.length < DESC_MIN) out.push(`Description is ${d.length} characters; use ${DESC_MIN}–${DESC_MAX}.`);
  if (city && !d.toLowerCase().includes(city)) out.push("Description doesn't name your city.");
  if (!CTA.test(d)) out.push("Description has no call to action (e.g. “Get a free quote today.”).");
  return out;
}
