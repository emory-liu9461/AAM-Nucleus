import type { WalkField, WalkTemplate } from "@/db/schema";

/*
 * Starting walkthrough by trade (a business works in one trade, so it has one walkthrough): a few key
 * measurements, kept short on purpose. Owners add more questions in Settings if they want them. Measurements carry rough labour hours and material cost per unit, and
 * condition questions carry adjusters (×1.4 for major repairs) that scale the area's labour. These are starting
 * estimates for a typical crew: every business should set its own in Settings.
 */

export const slugKey = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "q";

type Opt = string | [string, number];
type More = Partial<Omit<WalkField, "key" | "label" | "kind">>;

/** A measurement that becomes a quote line: hours per unit (labour) and material cost per unit (dollars). */
const m = (label: string, unit: string, hoursPer?: number, materialCost?: number, more: More = {}): WalkField => ({ key: slugKey(label), label, kind: "number", unit, quote: true, hoursPer, materialCost, ...more });
/** A measurement that's only a note (not a quote line). */
const size = (label: string, unit: string, more: More = {}): WalkField => ({ key: slugKey(label), label, kind: "number", unit, ...more });
const opts = (list: Opt[]) => ({ options: list.map((o) => (Array.isArray(o) ? o[0] : o)), factors: Object.fromEntries(list.flatMap((o): [string, number][] => (Array.isArray(o) && o[1] !== 1 ? [o] : []))) as Record<string, number> });
/** Pick one; options given as [label, factor] adjust the area's labour. */
const pick = (label: string, list: Opt[], more: More = {}): WalkField => {
  const o = opts(list);
  return { key: slugKey(label), label, kind: "choice", options: o.options, ...(Object.keys(o.factors).length ? { factors: o.factors } : {}), ...more };
};
const note = (label: string, more: More = {}): WalkField => ({ key: slugKey(label), label, kind: "text", ...more });
const ask = { ask: true } as const;

const STOREYS = pick("Storeys", [["1", 1], ["2", 1.2], ["3", 1.45]], ask);

const W = (fields: WalkField[], tasks: string[], areaHint: string, standard?: true): WalkTemplate => ({ key: "walkthrough", name: "Walkthrough", fields, tasks, areaHint, ...(standard ? { standard } : {}) });

export const PRESETS: { match: RegExp; walk: WalkTemplate }[] = [
  {
    match: /paint|stain|coating/i,
    walk: W([
      size("Total area", "sq ft", ask),
      m("Walls", "sq ft", 0.01, 0.3, { hint: "Wall area to paint", ...ask }),
      m("Ceiling", "sq ft", 0.012, 0.25),
      m("Doors", "each", 0.75, 8),
      m("Cabinets", "each", 1.5, 10, { hint: "Doors and drawer fronts" }),
    ], ["Patch and sand", "Trim and baseboards", "Prime", "Exterior siding"], "Area, e.g. Main floor, Kitchen, Whole job"),
  },
  {
    match: /clean|maid|janitor/i,
    walk: W([
      m("Total area", "sq ft", 0.0012, 0.01, ask),
      pick("Clean type", [["Regular", 1], ["Deep", 1.6], ["Move-in / move-out", 1.8]], ask),
      m("Bathrooms", "each", 0.5, 1, ask),
      pick("Condition", [["Light", 0.9], ["Average", 1], ["Heavy", 1.4]], ask),
    ], ["Inside oven", "Inside fridge", "Inside cabinets", "Windows", "Carpets"], "Area, e.g. Whole home, Main floor", true),
  },
  {
    match: /roof/i,
    walk: W([
      m("Roof area", "sq ft", 0.02, 1.5, ask),
      pick("Roof type", ["Asphalt shingle", "Metal", "Flat / membrane"], ask),
      pick("Pitch", [["Low", 1], ["Medium", 1.15], ["Steep", 1.4]]),
      size("Layers to remove", "each", { hint: "Old layers of roofing" }),
    ], ["Replace flashing", "New vents", "Replace decking", "Gutters"], "Section, e.g. Main roof, Garage"),
  },
  {
    match: /floor|tile|carpet|hardwood/i,
    walk: W([
      m("Floor area", "sq ft", 0.05, 3, ask),
      pick("Material", ["Hardwood", "Laminate / vinyl", "Tile", "Carpet"], ask),
      m("Old flooring to remove", "sq ft", 0.015, 0),
      m("Stairs", "each", 1, 25),
    ], ["Level subfloor", "Baseboards", "Transitions"], "Room, e.g. Kitchen, Main floor"),
  },
  {
    match: /landscap|lawn|garden|yard/i,
    walk: W([
      m("Lawn area", "sq ft", 0.0002, 0, ask),
      m("Garden beds", "sq ft", 0.02, 0.6),
      m("Hedges", "linear ft", 0.05, 0),
      pick("How often", [["One time", 1], ["Weekly", 0.85], ["Every 2 weeks", 0.9]], ask),
    ], ["Spring clean-up", "Fall clean-up", "Mulch", "Sod", "Aerate"], "Area, e.g. Front yard, Back yard", true),
  },
  {
    match: /plumb/i,
    walk: W([
      m("Pipe", "linear ft", 0.25, 4, { hint: "Length to replace or run" }),
      pick("Pipe type", [["PEX", 1], ["Copper", 1.3], ["PVC / ABS", 1]]),
      m("Fixtures", "each", 1.5, 0, { hint: "Taps, toilets, sinks to install", ...ask }),
      pick("Access", [["Open", 1], ["Behind drywall", 1.3], ["Crawlspace", 1.5]]),
    ], ["Shut-off valve", "Water heater", "Drain clearing", "Permit"], "Area, e.g. Kitchen, Main bath"),
  },
  {
    match: /electric/i,
    walk: W([
      m("Outlets and switches", "each", 0.5, 12, ask),
      m("Light fixtures", "each", 0.75, 0, ask),
      m("New circuits", "each", 2.5, 60),
      pick("Access", [["Open", 1], ["Finished walls", 1.3]]),
    ], ["Panel upgrade", "EV charger", "Smoke detectors", "Permit"], "Area, e.g. Kitchen, Basement"),
  },
  {
    match: /hvac|heating|cooling|furnace|air cond/i,
    walk: W([
      size("Home size", "sq ft", ask),
      pick("Equipment", ["Furnace", "Air conditioner", "Heat pump", "Boiler"], ask),
      m("Units to install", "each", 8, 0),
      m("Duct work", "linear ft", 0.3, 6),
    ], ["Thermostat", "Remove old unit", "Permit"], "Area, e.g. Whole home"),
  },
  {
    match: /drywall|plaster/i,
    walk: W([
      m("Board to hang", "sq ft", 0.02, 0.6, ask),
      m("Patches", "each", 0.75, 5),
      pick("Finish level", [["Level 4", 1], ["Level 5 (smooth)", 1.3]]),
    ], ["Remove old drywall", "Texture ceiling", "Prime"], "Room, e.g. Basement, Living room"),
  },
  {
    match: /fenc|deck/i,
    walk: W([
      m("Fence", "linear ft", 0.25, 20, ask),
      m("Deck", "sq ft", 0.15, 12, ask),
      m("Gates and stairs", "each", 3, 150),
      pick("Material", ["Pressure-treated", "Cedar", "Composite", "Vinyl / chain link"], ask),
    ], ["Remove old fence or deck", "Stain", "Railing", "Permit"], "Area, e.g. Back yard"),
  },
  {
    match: /concrete|paving|masonry|asphalt|interlock/i,
    walk: W([
      m("Area", "sq ft", 0.06, 6, ask),
      pick("Type", ["Concrete", "Interlock / pavers", "Asphalt"], ask),
      m("Old surface to remove", "sq ft", 0.02, 0),
    ], ["Excavate", "Base gravel", "Steps", "Sealing"], "Area, e.g. Driveway, Patio"),
  },
  {
    match: /pressure|power wash|window clean|gutter|exterior clean/i,
    walk: W([
      m("Surface to wash", "sq ft", 0.004, 0.02, ask),
      m("Windows", "each", 0.15, 0.1, ask),
      m("Gutters", "linear ft", 0.03, 0),
      STOREYS,
    ], ["House wash", "Driveway", "Deck", "Gutter flush"], "Side, e.g. Front, Back", true),
  },
  {
    match: /.*/,
    walk: W([
      size("Area", "sq ft", ask),
      m("Hours estimated", "hours", 1, 0, { hint: "Your best guess on site" }),
      note("Materials needed"),
    ], ["Demolition", "Disposal", "Permit", "Clean-up"], "Area, e.g. Kitchen, Main bath, Whole job"),
  },
];

/** The starting walkthrough for a trade. */
export function presetWalkthrough(trade: string): WalkTemplate {
  return structuredClone((PRESETS.find((p) => p.match.test(trade)) ?? PRESETS[PRESETS.length - 1]).walk);
}
