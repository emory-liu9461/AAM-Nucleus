import type { Business, JobScope, QuoteItems, WalkField, WalkTemplate } from "@/db/schema";
import { presetTemplates, slugKey } from "./walk-presets";

export { slugKey };

/*
 * The job description: built by whoever sees the job (on the site visit, in the Field app or the office)
 * before anyone prices it, following one of the business's walkthroughs (one per kind of job). Area by area,
 * what's to be done and how much of it, plus finishes, site conditions and what's not included. Quoting waits
 * until it's marked ready, or for a standard job the customer's answers cover. A new quote starts from it: the
 * scope text, labour hours and materials per measured item (scaled by condition adjusters), a line per task.
 */

export type ScopeArea = JobScope["areas"][number];
export type ScopeTask = ScopeArea["tasks"][number];
export type ScopeMeasure = NonNullable<ScopeArea["measures"]>[number];

export const WALK_KINDS: [WalkField["kind"], string][] = [
  ["number", "Measurement (number)"],
  ["choice", "Pick one"],
  ["multi", "Tick all that apply"],
  ["yes", "Yes / no"],
  ["text", "Note"],
];

/** The business's walkthrough templates: saved ones, or the trade's starting set. */
export function walkTemplates(b: Pick<Business, "trade" | "walkSetup">): WalkTemplate[] {
  const w = b.walkSetup;
  if (w?.templates?.length) return w.templates;
  // Saved before templates: one template with the old questions.
  if (w?.fields?.length) return [{ key: "walkthrough", name: "Walkthrough", fields: w.fields, tasks: w.tasks ?? [], areaHint: w.areaHint }];
  return presetTemplates(b.trade);
}

/**
 * The template for a request: the one already used for its job description, else the first whose service
 * words (or name) appear in what the customer asked for, else the first.
 */
export function templateFor(b: Pick<Business, "trade" | "walkSetup">, w: { scope?: JobScope | null; text?: string | null } = {}): WalkTemplate {
  const all = walkTemplates(b);
  const used = w.scope?.template && all.find((x) => x.key === w.scope!.template);
  if (used) return used;
  const text = (w.text ?? "").toLowerCase();
  if (text) {
    const hit = all.find((x) => text.includes(x.name.toLowerCase())) ?? all.find((x) => (x.services ?? []).some((s) => s && text.includes(s.toLowerCase())));
    if (hit) return hit;
  }
  return all[0];
}

/** Every field key across templates (for reading answers before we know which template applies). */
export const allFields = (b: Pick<Business, "trade" | "walkSetup">) => {
  const seen = new Map<string, WalkField>();
  for (const t of walkTemplates(b)) for (const f of t.fields) if (!seen.has(f.key)) seen.set(f.key, f);
  return [...seen.values()];
};

/** The measurement a standard job is quoted on: the first one asked of the customer that's a quote line. */
export const mainMeasure = (t: WalkTemplate) => t.fields.find((f) => f.kind === "number" && f.quote && f.ask) ?? t.fields.find((f) => f.kind === "number" && f.quote);

/** A standard job the customer described well enough to quote on the default rates, without a walkthrough. */
export function standardReady(t: WalkTemplate, s: JobScope | null | undefined) {
  const main = mainMeasure(t);
  return Boolean(t.standard && main && s?.areas.some((a) => a.measures?.some((x) => x.key === main.key && x.qty)));
}

/** Quoting can start: the job is described (marked ready), or it's a standard job the customer's answers cover. */
export const canQuote = (s: JobScope | null | undefined) => Boolean(s && (s.ready || s.standard) && scopeFilled(s));

/** Who "wrote" a job description filled from the customer's own answers, until someone on the team saves it. */
export const CUSTOMER_ID = "customer";

/** The questions asked of the customer up front (website form, AI chat, texts). */
export const askFields = (t: WalkTemplate) => t.fields.filter((f) => f.ask);

/** Each kind of job with its up-front questions, for quote forms (the customer's service choice picks one). */
export const questionSets = (b: Pick<Business, "trade" | "walkSetup">) =>
  walkTemplates(b).map((t) => ({ key: t.key, name: t.name, services: t.services ?? [], questions: askFields(t).map(({ key, label, kind, unit, options, hint }) => ({ key, label, kind, unit, options, hint })) })).filter((s) => s.questions.length);

/**
 * Loose answers (a form field, or what the AI read from a message) into builder values for one area:
 * options matched without case, "yes"-like ticks, the first number in "about 400 sq ft".
 */
export function answersToValues(fields: WalkField[], answers: Record<string, string>): Record<string, string | boolean | string[]> {
  const out: Record<string, string | boolean | string[]> = {};
  const match = (q: WalkField, v: string) => q.options?.find((o) => o.toLowerCase() === v.trim().toLowerCase());
  for (const q of fields) {
    const raw = String(answers[q.key] ?? "").trim();
    if (!raw) continue;
    if (q.kind === "number") {
      const n = raw.replace(/,/g, "").match(/\d+(\.\d+)?/);
      if (n) out[q.key] = n[0];
    } else if (q.kind === "yes") {
      if (/^(yes|y|on|true|1)\b/i.test(raw)) out[q.key] = true;
    } else if (q.kind === "multi") {
      const picked = raw.split(/[|,;]/).map((x) => match(q, x)).filter((x): x is string => Boolean(x));
      if (picked.length) out[q.key] = [...new Set(picked)];
    } else if (q.kind === "choice") {
      const m = match(q, raw);
      if (m) out[q.key] = m;
    } else out[q.key] = raw.slice(0, 300);
  }
  return out;
}

/** "Major repairs ×1.4" -> ["Major repairs", 1.4] (also " x1.4" or " *1.4"; "2x4" stays an option). */
export function splitFactor(o: string): [string, number | null] {
  const mm = o.match(/^(.*?\S)\s*(?:×|\s[x*])\s*(\d+(?:\.\d+)?)\s*$/i);
  if (!mm || !mm[1].trim()) return [o.trim(), null];
  return [mm[1].trim(), Number(mm[2])];
}
/** Options with their adjusters, for the settings editor: "Good, Minor patching ×1.15". */
export const optionsText = (q: WalkField) => (q.options ?? []).map((o) => (q.factors?.[o] && q.factors[o] !== 1 ? `${o} ×${q.factors[o]}` : o)).join(", ");

const num = (v: unknown, max: number) => {
  const n = Number(v);
  return v !== "" && v != null && Number.isFinite(n) && n > 0 ? Math.min(max, Math.round(n * 10000) / 10000) : undefined;
};

/** Read one template's questions from the settings editor, with unique keys. */
export function parseWalkFields(v: unknown): WalkField[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const kinds = WALK_KINDS.map(([k]) => k);
  return v.slice(0, 40).flatMap((x: Record<string, unknown>): WalkField[] => {
    const label = clip(x?.label, 80);
    if (!label) return [];
    let kind = kinds.includes(x?.kind as WalkField["kind"]) ? (x.kind as WalkField["kind"]) : "text";
    let key = clip(x?.key, 40) || slugKey(label);
    while (seen.has(key)) key = `${key}_2`;
    seen.add(key);
    const base = { key, label, hint: clip(x?.hint, 120) || undefined, ask: Boolean(x?.ask) || undefined };
    if (kind === "choice" || kind === "multi") {
      const parts = (Array.isArray(x?.options) ? x.options : String(x?.options ?? "").split(",")).map((o: unknown) => splitFactor(clip(o, 70))).filter(([o]: [string, number | null]) => o).slice(0, 20) as [string, number | null][];
      if (!parts.length) kind = "text";
      else {
        const factors = kind === "choice" ? Object.fromEntries(parts.filter(([, f]) => f && f !== 1 && f <= 10).map(([o, f]) => [o.slice(0, 60), f as number])) : {};
        return [{ ...base, kind, options: parts.map(([o]) => o.slice(0, 60)), ...(Object.keys(factors).length ? { factors, factorMaterials: Boolean(x?.factorMaterials) || undefined } : {}) }];
      }
    }
    if (kind === "yes") {
      const f = num(x?.yesFactor, 10);
      return [{ ...base, kind, ...(f && f !== 1 ? { factors: { Yes: f }, factorMaterials: Boolean(x?.factorMaterials) || undefined } : {}) }];
    }
    if (kind === "number") {
      const quote = Boolean(x?.quote);
      return [{ ...base, kind, unit: clip(x?.unit, 24) || undefined, quote, ...(quote ? { hoursPer: num(x?.hoursPer, 1000), materialCost: num(x?.materialCost, 100000) } : {}) }];
    }
    return [{ ...base, kind: "text" }];
  });
}

/** Read the walkthrough templates from the settings editor (JSON). */
export function parseWalkTemplates(raw: string): WalkTemplate[] {
  let v: unknown;
  try {
    v = JSON.parse(raw || "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(v)) return [];
  const keys = new Set<string>();
  return v.slice(0, 12).flatMap((x: Record<string, unknown>): WalkTemplate[] => {
    const name = clip(x?.name, 60);
    const fields = parseWalkFields(x?.fields);
    if (!name || !fields.length) return [];
    let key = clip(x?.key, 40) || slugKey(name);
    while (keys.has(key)) key = `${key}_2`;
    keys.add(key);
    const list = (y: unknown, n: number, len: number) => (Array.isArray(y) ? y : String(y ?? "").split(/[\n,]/)).map((s: unknown) => clip(s, len)).filter(Boolean).slice(0, n);
    return [{ key, name, services: list(x?.services, 30, 40), fields, tasks: list(x?.tasks, 40, 120), areaHint: clip(x?.areaHint, 120) || undefined, ...(x?.standard ? { standard: true } : {}) }];
  });
}

export const SCOPE_UNITS = ["sq ft", "linear ft", "each", "rooms", "hours", "sq m", "m"];

const clip = (v: unknown, n: number) => String(v ?? "").replace(/\r\n/g, "\n").trim().slice(0, n);

/** The adjuster an answer carries (snapshotted, so later setting changes don't move old descriptions). */
const adj = (q: WalkField, answer: string) => (q.factors?.[answer] && q.factors[answer] !== 1 ? { factor: q.factors[answer], factorMaterials: q.factorMaterials || undefined } : {});

/** Turn an area's answers ({key: value}) into measures, in the order of the walkthrough questions. */
function readMeasures(values: unknown, fields: WalkField[]): ScopeMeasure[] {
  const v = values && typeof values === "object" ? (values as Record<string, unknown>) : {};
  return fields.flatMap((q): ScopeMeasure[] => {
    const raw = v[q.key];
    if (q.kind === "number") {
      const n = Number(raw);
      if (raw === "" || raw == null || !Number.isFinite(n) || n <= 0) return [];
      const qty = Math.round(n * 100) / 100;
      return [{ key: q.key, label: q.label, value: `${qty.toLocaleString("en-CA")}${q.unit ? ` ${q.unit}` : ""}`, qty, unit: q.unit, quote: q.quote || undefined, hoursPer: q.quote ? q.hoursPer : undefined, materialCost: q.quote ? q.materialCost : undefined }];
    }
    if (q.kind === "yes") return raw === true || raw === "on" || raw === "yes" ? [{ key: q.key, label: q.label, value: "Yes", ...adj(q, "Yes") }] : [];
    if (q.kind === "multi") {
      const picked = (Array.isArray(raw) ? raw : []).map(String).filter((o) => q.options?.includes(o));
      return picked.length ? [{ key: q.key, label: q.label, value: picked.join(", ") }] : [];
    }
    const t = clip(raw, 300);
    if (!t || (q.kind === "choice" && !q.options?.includes(t))) return [];
    return [{ key: q.key, label: q.label, value: t, ...(q.kind === "choice" ? adj(q, t) : {}) }];
  });
}

/** Read the areas the builder sends (JSON), keeping only real entries. */
export function parseAreas(raw: string, fields: WalkField[] = []): ScopeArea[] {
  let v: unknown;
  try {
    v = JSON.parse(raw || "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(v)) return [];
  return v.slice(0, 40).map((a) => {
    const tasks = (Array.isArray(a?.tasks) ? a.tasks : []).slice(0, 60).map((t: Record<string, unknown>) => {
      const qty = Number(t?.qty);
      return { task: clip(t?.task, 200), qty: t?.qty !== "" && t?.qty != null && Number.isFinite(qty) && qty > 0 ? Math.round(qty * 100) / 100 : null, unit: clip(t?.unit, 20) || undefined, notes: clip(t?.notes, 300) || undefined };
    }).filter((t: ScopeTask) => t.task);
    const measures = readMeasures(a?.values, fields);
    return { name: clip(a?.name, 80) || "Whole job", ...(measures.length ? { measures } : {}), tasks };
  }).filter((a) => a.tasks.length || a.measures?.length);
}

/** Tasks plus answered walkthrough questions, across every area. */
export const taskCount = (s: JobScope | null | undefined) => (s?.areas ?? []).reduce((n, a) => n + a.tasks.length + (a.measures?.length ?? 0), 0);
export const scopeFilled = (s: JobScope | null | undefined) => Boolean(s && (taskCount(s) > 0 || s.summary?.trim()));

const qtyText = (t: ScopeTask) => (t.qty ? ` (${t.qty.toLocaleString("en-CA")}${t.unit ? ` ${t.unit}` : ""})` : "");

/** The scope of work for the customer's quote, written from the job description. */
export function scopeText(s: JobScope): string {
  const parts: string[] = [];
  if (s.summary?.trim()) parts.push(s.summary.trim());
  for (const a of s.areas) {
    const lines = [...(a.measures ?? []).map((m) => `- ${m.label}: ${m.value}`), ...a.tasks.map((t) => `- ${t.task}${qtyText(t)}${t.notes ? `: ${t.notes}` : ""}`)];
    parts.push(`${a.name}:\n${lines.join("\n")}`);
  }
  if (s.finishes?.trim()) parts.push(`Materials and finishes: ${s.finishes.trim()}`);
  if (s.exclusions?.trim()) parts.push(`Not included: ${s.exclusions.trim()}`);
  return parts.join("\n\n");
}

const round = (n: number, step: number) => Math.round(n / step) * step;

/** The area's adjusters multiplied: [labour, materials]. */
export function areaFactor(a: ScopeArea): [number, number] {
  let l = 1;
  let mat = 1;
  for (const m of a.measures ?? []) if (m.factor) {
    l *= m.factor;
    if (m.factorMaterials) mat *= m.factor;
  }
  return [l, mat];
}

/**
 * The quote lines a job description gives: for each measured quote item, labour (quantity × hours per unit ×
 * the area's adjusters) and materials (quantity × cost per unit); one labour line per other task (hours left
 * for the office). Prices come from these costs and the quote's margin.
 */
export function scopeItems(s: JobScope, rate: number): Pick<QuoteItems, "labour" | "materials"> {
  const labour: QuoteItems["labour"] = [];
  const materials: QuoteItems["materials"] = [];
  for (const a of s.areas) {
    const at = s.areas.length > 1 || a.name !== "Whole job" ? `${a.name}: ` : "";
    const [lf, mf] = areaFactor(a);
    const why = (a.measures ?? []).filter((m) => m.factor).map((m) => `${m.label.toLowerCase()} ${m.value === "Yes" ? "" : `${m.value.toLowerCase()} `}×${m.factor}`).join(", ");
    for (const m of (a.measures ?? []).filter((x) => x.quote && x.qty)) {
      const hours = m.hoursPer ? Math.max(0.25, round(m.qty! * m.hoursPer * lf, 0.25)) : 0;
      labour.push({ description: `${at}${m.label} (${m.value})${hours && lf !== 1 ? ` · ${why}` : ""}`.slice(0, 200), workers: 1, hours, rate, kind: "work" });
      if (m.materialCost) materials.push({ name: `${at}Materials for ${m.label.toLowerCase()}${mf !== 1 ? ` (×${Math.round(mf * 100) / 100})` : ""}`.slice(0, 200), unit: m.unit ?? "each", qty: m.qty!, unitCost: Math.round(m.materialCost * mf * 10000) / 10000 });
    }
    for (const t of a.tasks) labour.push({ description: `${at}${t.task}${qtyText(t)}`.slice(0, 200), workers: 1, hours: 0, rate, kind: "work" });
  }
  return { labour, materials };
}

