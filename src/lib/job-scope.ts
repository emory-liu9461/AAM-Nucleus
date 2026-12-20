import type { Business, JobScope, QuoteItems, WalkField, WalkSetup } from "@/db/schema";

/*
 * The job description: built by whoever sees the job (on the site visit, in the Field app or the office)
 * before anyone prices it. Area by area, what's to be done and how much of it, plus finishes, site
 * conditions and what's not included. A new quote starts from it: its scope text for the customer, and one
 * labour line per task for the office to put hours on.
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

const f = (label: string, kind: WalkField["kind"], more: Partial<WalkField> = {}): WalkField => ({ key: slugKey(label), label, kind, ...more });

/** The walkthrough questions a trade starts with, until the owner changes them. */
export function defaultWalkFields(trade: string): WalkField[] {
  if (/paint/i.test(trade))
    return [
      f("Surfaces to paint", "multi", { options: ["Walls", "Ceiling", "Trim and baseboards", "Doors", "Closets", "Windows"] }),
      f("Which walls", "text", { hint: "e.g. all 4, or just the fireplace wall" }),
      f("Wall area", "number", { unit: "sq ft", quote: true, hint: "Perimeter × height, less big openings" }),
      f("Ceiling area", "number", { unit: "sq ft", quote: true }),
      f("Trim and baseboards", "number", { unit: "linear ft", quote: true }),
      f("Doors", "number", { unit: "each", quote: true }),
      f("Wall condition", "choice", { options: ["Good", "Minor patching", "Major repairs"] }),
      f("Colour and sheen", "text"),
      f("Colour change (needs extra coat)", "yes"),
    ];
  if (/clean|maid|janitor/i.test(trade))
    return [
      f("Area", "number", { unit: "sq ft", quote: true }),
      f("Bathrooms", "number", { unit: "each", quote: true }),
      f("Clean type", "choice", { options: ["Regular", "Deep", "Move-in / move-out", "Post-construction"] }),
      f("Condition", "choice", { options: ["Light", "Average", "Heavy"] }),
      f("Extras", "multi", { options: ["Inside oven", "Inside fridge", "Inside cabinets", "Windows inside", "Walls", "Carpets"] }),
      f("Pets", "yes"),
    ];
  if (/roof/i.test(trade))
    return [
      f("Roof area", "number", { unit: "squares", quote: true, hint: "1 square = 100 sq ft" }),
      f("Pitch", "choice", { options: ["Low (under 4/12)", "Walkable (4–7/12)", "Steep (8/12+)"] }),
      f("Layers to tear off", "number", { unit: "each" }),
      f("Sheathing to replace", "number", { unit: "sheets", quote: true }),
      f("Skylights and chimneys", "number", { unit: "each", quote: true }),
      f("Eavestrough", "number", { unit: "linear ft", quote: true }),
      f("Shingle and colour", "text"),
    ];
  if (/floor/i.test(trade))
    return [
      f("Floor area", "number", { unit: "sq ft", quote: true }),
      f("Current floor", "choice", { options: ["Carpet", "Laminate", "Hardwood", "Tile", "Vinyl", "Concrete"] }),
      f("New floor", "text"),
      f("Remove old floor", "yes"),
      f("Baseboards", "number", { unit: "linear ft", quote: true }),
      f("Stairs", "number", { unit: "each", quote: true }),
      f("Subfloor condition", "choice", { options: ["Good", "Needs levelling", "Needs repair"] }),
    ];
  if (/landscap|lawn|garden/i.test(trade))
    return [
      f("Lawn area", "number", { unit: "sq ft", quote: true }),
      f("Garden beds", "number", { unit: "sq ft", quote: true }),
      f("Hedges", "number", { unit: "linear ft", quote: true }),
      f("Work", "multi", { options: ["Cut and edge", "Clean-up", "Mulch", "Planting", "Sod", "Hardscape"] }),
      f("Haul away", "yes"),
    ];
  return [
    f("Area", "number", { unit: "sq ft", quote: true }),
    f("Work", "multi", { options: ["Demolition", "Framing", "Drywall", "Electrical", "Plumbing", "Finishing", "Paint"] }),
    f("Condition", "choice", { options: ["Good", "Fair", "Poor"] }),
    f("Access", "text"),
  ];
}

/** The business's walkthrough: what to ask and measure per area, and the quick-pick tasks. */
export function walkSetup(b: Pick<Business, "trade" | "walkSetup">): WalkSetup {
  const w = b.walkSetup;
  return { fields: w?.fields?.length ? w.fields : defaultWalkFields(b.trade), tasks: w?.tasks?.length ? w.tasks : taskIdeas(b.trade), areaHint: w?.areaHint, updatedAt: w?.updatedAt };
}

export function slugKey(label: string) {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "q";
}

/** Read the walkthrough questions from the settings editor (JSON), with unique keys. */
export function parseWalkFields(raw: string): WalkField[] {
  let v: unknown;
  try {
    v = JSON.parse(raw || "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const kinds = WALK_KINDS.map(([k]) => k);
  return v.slice(0, 30).flatMap((x: Record<string, unknown>): WalkField[] => {
    const label = clip(x?.label, 80);
    if (!label) return [];
    const kind = kinds.includes(x?.kind as WalkField["kind"]) ? (x.kind as WalkField["kind"]) : "text";
    let key = clip(x?.key, 40) || slugKey(label);
    while (seen.has(key)) key = `${key}_2`;
    seen.add(key);
    const options = kind === "choice" || kind === "multi" ? (Array.isArray(x?.options) ? x.options : String(x?.options ?? "").split(",")).map((o: unknown) => clip(o, 60)).filter(Boolean).slice(0, 20) : undefined;
    if (options && !options.length) return [{ key, label, kind: "text" as const, hint: clip(x?.hint, 120) || undefined }];
    return [{ key, label, kind, options, unit: kind === "number" ? clip(x?.unit, 20) || undefined : undefined, quote: kind === "number" && Boolean(x?.quote), hint: clip(x?.hint, 120) || undefined }];
  });
}

export const SCOPE_UNITS = ["sq ft", "linear ft", "each", "rooms", "hours", "sq m", "m"];

/** Common tasks for the trade, offered as quick picks when adding a task. */
export function taskIdeas(trade: string): string[] {
  if (/paint/i.test(trade)) return ["Paint walls", "Paint ceiling", "Paint trim and baseboards", "Paint doors and frames", "Patch and sand", "Prime new drywall", "Stain or seal", "Remove wallpaper", "Caulk gaps"];
  if (/clean|maid|janitor/i.test(trade)) return ["Deep clean", "Kitchen clean", "Bathroom clean", "Floors", "Windows inside", "Inside appliances", "Baseboards and trim", "Move-out clean", "Carpet shampoo"];
  if (/roof/i.test(trade)) return ["Tear off shingles", "Replace sheathing", "Install underlayment", "Install shingles", "Flashing", "Vents", "Eavestrough", "Dispose of old roof"];
  if (/floor/i.test(trade)) return ["Remove old flooring", "Level subfloor", "Install underlay", "Install flooring", "Baseboards and transitions", "Stairs"];
  if (/landscap|lawn|garden/i.test(trade)) return ["Lawn cut", "Edge and trim", "Clean up beds", "Mulch", "Plant", "Sod", "Hardscape", "Haul away"];
  return ["Demolition", "Framing", "Drywall", "Electrical", "Plumbing", "Finish carpentry", "Paint", "Clean-up and disposal"];
}

const clip = (v: unknown, n: number) => String(v ?? "").replace(/\r\n/g, "\n").trim().slice(0, n);

/** Turn an area's answers ({key: value}) into measures, in the order of the walkthrough questions. */
function readMeasures(values: unknown, fields: WalkField[]): ScopeMeasure[] {
  const v = values && typeof values === "object" ? (values as Record<string, unknown>) : {};
  return fields.flatMap((q) => {
    const raw = v[q.key];
    if (q.kind === "number") {
      const n = Number(raw);
      if (raw === "" || raw == null || !Number.isFinite(n) || n <= 0) return [];
      const qty = Math.round(n * 100) / 100;
      return [{ key: q.key, label: q.label, value: `${qty.toLocaleString("en-CA")}${q.unit ? ` ${q.unit}` : ""}`, qty, unit: q.unit, quote: q.quote || undefined }];
    }
    if (q.kind === "yes") return raw === true || raw === "on" || raw === "yes" ? [{ key: q.key, label: q.label, value: "Yes" }] : [];
    if (q.kind === "multi") {
      const picked = (Array.isArray(raw) ? raw : []).map(String).filter((o) => q.options?.includes(o));
      return picked.length ? [{ key: q.key, label: q.label, value: picked.join(", ") }] : [];
    }
    const t = clip(raw, 300);
    if (!t || (q.kind === "choice" && !q.options?.includes(t))) return [];
    return [{ key: q.key, label: q.label, value: t }];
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

/** One labour line per measured quote item and per task, for the office to put workers and hours on (hours start at 0). */
export function scopeLabour(s: JobScope, rate: number): QuoteItems["labour"] {
  return s.areas.flatMap((a) => {
    const at = s.areas.length > 1 || a.name !== "Whole job" ? `${a.name}: ` : "";
    return [
      ...(a.measures ?? []).filter((m) => m.quote && m.qty).map((m) => `${at}${m.label} (${m.value})`),
      ...a.tasks.map((t) => `${at}${t.task}${qtyText(t)}`),
    ].map((d) => ({ description: d.slice(0, 200), workers: 1, hours: 0, rate, kind: "work" as const }));
  });
}
