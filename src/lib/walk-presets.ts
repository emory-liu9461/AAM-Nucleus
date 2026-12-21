import type { WalkField, WalkTemplate } from "@/db/schema";

/*
 * Starting walkthrough by trade (a business works in one trade, so it has one walkthrough). Listed in parts
 * (e.g. interior and exterior painting) and merged into one set of questions. Measurements carry rough labour hours and material cost per unit, and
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
const multi = (label: string, list: string[], more: More = {}): WalkField => ({ key: slugKey(label), label, kind: "multi", options: list, ...more });
/** Yes/no; with a factor, "yes" adjusts the area's labour. */
const yes = (label: string, factor?: number, more: More = {}): WalkField => ({ key: slugKey(label), label, kind: "yes", ...(factor ? { factors: { Yes: factor } } : {}), ...more });
const note = (label: string, more: More = {}): WalkField => ({ key: slugKey(label), label, kind: "text", ...more });
const ask = { ask: true } as const;

const t = (name: string, services: string[], areaHint: string, fields: WalkField[], tasks: string[], standard?: true): WalkTemplate => ({ key: slugKey(name), name, services, areaHint, fields, tasks, ...(standard ? { standard } : {}) });

const HEIGHT = pick("Ceiling height", [["8 ft", 1], ["9–10 ft", 1.1], ["12 ft or more", 1.3]]);
const STOREYS = pick("Storeys", [["1", 1], ["2", 1.2], ["3", 1.45]], ask);

export const PRESETS: { match: RegExp; templates: WalkTemplate[] }[] = [
  {
    match: /paint|stain|coating/i,
    templates: [
      t("Interior painting", ["interior", "inside", "room", "wall", "ceiling", "cabinet"], "Room, e.g. Living room, Main bedroom", [
        multi("Surfaces to paint", ["Walls", "Ceiling", "Trim and baseboards", "Doors", "Windows", "Closets"], ask),
        note("Which walls", { hint: "e.g. all 4, or just the fireplace wall", ...ask }),
        m("Wall area", "sq ft", 0.01, 0.3, { hint: "Perimeter × height, less big openings" }),
        m("Ceiling area", "sq ft", 0.012, 0.25),
        m("Trim and baseboards", "linear ft", 0.03, 0.15),
        m("Doors", "each", 0.75, 8),
        m("Windows", "each", 0.5, 4),
        m("Closets", "each", 1, 15),
        pick("Wall condition", [["Good", 1], ["Minor patching", 1.15], ["Major repairs", 1.4]]),
        HEIGHT,
        yes("Colour change (extra coat)", 1.3, { factorMaterials: true, ...ask }),
        yes("Furniture to move", 1.1),
        note("Colour and sheen", ask),
      ], ["Patch and sand", "Prime new drywall", "Remove wallpaper", "Caulk gaps", "Stain or seal"]),
      t("Exterior painting", ["exterior", "outside", "siding", "house", "deck", "fence", "shed"], "Side, e.g. Front, Back, Garage", [
        pick("Siding type", [["Wood", 1.1], ["Vinyl", 1], ["Stucco", 1.2], ["Brick", 1.25]], ask),
        STOREYS,
        m("Siding area", "sq ft", 0.012, 0.35),
        m("Trim and fascia", "linear ft", 0.04, 0.2),
        m("Doors", "each", 1, 10),
        m("Shutters", "each", 0.5, 5),
        m("Deck or fence", "sq ft", 0.015, 0.25),
        pick("Peeling", [["None", 1], ["Some", 1.2], ["Heavy (scrape everything)", 1.5]]),
        yes("Power wash first", 1.05),
        note("Ladder or lift access"),
        note("Colour and sheen", ask),
      ], ["Power wash", "Scrape and sand", "Prime bare wood", "Caulk", "Stain deck"]),
    ],
  },
  {
    match: /clean|maid|janitor/i,
    templates: [
      t("Home cleaning", ["home", "house", "apartment", "condo", "move", "deep", "regular", "construction"], "Floor, e.g. Main floor, Basement, Whole home", [
        pick("Clean type", [["Regular", 1], ["Deep", 1.6], ["Move-in / move-out", 1.8], ["Post-construction", 2.2]], ask),
        pick("How often", [["One time", 1], ["Weekly", 0.8], ["Every 2 weeks", 0.85], ["Monthly", 0.95]], ask),
        m("Floor area", "sq ft", 0.0012, 0.01, ask),
        m("Bedrooms", "each", 0.35, 0.5, ask),
        m("Bathrooms", "each", 0.5, 1, ask),
        m("Kitchens", "each", 0.75, 1.5),
        m("Windows (inside)", "each", 0.1, 0.1),
        multi("Extras", ["Inside oven", "Inside fridge", "Inside cabinets", "Walls", "Carpets", "Laundry"], ask),
        pick("Condition", [["Light", 0.9], ["Average", 1], ["Heavy", 1.4]], ask),
        yes("Pets", 1.1, ask),
      ], ["Inside oven", "Inside fridge", "Inside cabinets", "Baseboards", "Carpet shampoo", "Blinds"], true),
      t("Office / commercial cleaning", ["office", "commercial", "store", "retail", "clinic", "janitorial"], "Area, e.g. Offices, Washrooms, Lobby", [
        pick("How often", [["One time", 1], ["Daily", 0.75], ["Weekly", 0.85], ["Every 2 weeks", 0.9]], ask),
        m("Floor area", "sq ft", 0.0008, 0.008, ask),
        m("Washrooms", "each", 0.4, 1, ask),
        m("Workstations", "each", 0.05, 0.05),
        m("Kitchenettes", "each", 0.4, 0.8),
        pick("Floors", [["Mostly hard floor", 1], ["Mixed", 1.05], ["Mostly carpet", 1.1]]),
        note("After-hours access", ask),
      ], ["Floor scrub and wax", "Carpet extraction", "Windows", "Garbage and recycling"], true),
    ],
  },
  {
    match: /roof/i,
    templates: [
      t("Roof replacement", ["replace", "re-roof", "reroof", "new roof", "shingle"], "Section, e.g. Main roof, Garage", [
        pick("Roof type", ["Asphalt shingle", "Metal", "Flat / membrane", "Tile"], ask),
        m("Roof area", "squares", 2.5, 150, { hint: "1 square = 100 sq ft" }),
        pick("Pitch", [["Low (under 4/12)", 1], ["Walkable (4–7/12)", 1], ["Steep (8/12+)", 1.5]]),
        pick("Layers to tear off", [["1", 1], ["2", 1.15], ["3 or more", 1.3]]),
        STOREYS,
        m("Sheathing to replace", "sheets", 0.5, 35),
        m("Vents", "each", 0.5, 40),
        m("Skylights and chimneys (flash)", "each", 2, 60),
        m("Eavestrough", "linear ft", 0.15, 8),
        note("Shingle and colour", ask),
      ], ["Tear off and dispose", "Ice and water shield", "Drip edge", "Ridge vent"]),
      t("Roof repair", ["repair", "leak", "missing", "damage", "flashing"], "Area, e.g. Back slope, Around chimney", [
        yes("Leaking now", undefined, ask),
        note("Where it leaks", ask),
        m("Repair area", "sq ft", 0.05, 2),
        m("Flashing", "linear ft", 0.2, 5),
        m("Shingles to replace", "bundles", 1, 45),
        pick("Pitch", [["Low (under 4/12)", 1], ["Walkable (4–7/12)", 1], ["Steep (8/12+)", 1.5]]),
        STOREYS,
      ], ["Replace damaged shingles", "Reseal flashing", "Replace boot", "Clear eavestrough"]),
    ],
  },
  {
    match: /floor|tile|carpet|hardwood/i,
    templates: [
      t("Flooring", [], "Room, e.g. Kitchen, Main floor", [
        pick("Current floor", ["Carpet", "Laminate", "Hardwood", "Tile", "Vinyl", "Concrete"], ask),
        pick("New floor", [["Laminate", 1], ["Vinyl plank", 0.9], ["Hardwood", 1.4], ["Tile", 2], ["Carpet", 0.7]], ask),
        m("Floor area", "sq ft", 0.04, 0, { hint: "Add 10% for waste on the material order" , ...ask }),
        yes("Remove old floor", 1.25, ask),
        m("Stairs", "each", 1.5, 20, ask),
        m("Baseboards and transitions", "linear ft", 0.05, 2),
        pick("Subfloor", [["Good", 1], ["Needs levelling", 1.2], ["Needs repair", 1.4]]),
        yes("Furniture to move", 1.05),
      ], ["Remove old flooring", "Level subfloor", "Install underlay", "Baseboards"]),
    ],
  },
  {
    match: /landscap|lawn|garden|yard/i,
    templates: [
      t("Lawn care", ["lawn", "mow", "cut", "grass", "maintenance", "clean"], "Area, e.g. Front yard, Back yard", [
        size("Lot size", "acres", ask),
        m("Lawn area", "sq ft", 0.0002, 0, ask),
        m("Trimming and edging", "linear ft", 0.004, 0),
        pick("How often", [["One time", 1], ["Weekly", 0.85], ["Every 2 weeks", 0.9]], ask),
        pick("Slope", [["Flat", 1], ["Moderate", 1.2], ["Steep", 1.5]]),
        pick("Growth", [["Normal", 1], ["Overgrown", 1.5], ["Very overgrown", 2]], ask),
        yes("Gate fits a mower"),
        yes("Haul away clippings", 1.1),
      ], ["Spring clean-up", "Fall clean-up", "Aerate", "Overseed", "Fertilize"], true),
      t("Landscape project", ["landscape", "garden", "sod", "mulch", "plant", "hardscape", "patio", "design"], "Area, e.g. Front beds, Backyard", [
        multi("Work", ["Garden beds", "Mulch", "Sod", "Planting", "Hedges", "Trees", "Hardscape"], ask),
        size("Lot size", "acres", ask),
        m("Garden beds", "sq ft", 0.02, 0.6),
        m("Sod", "sq ft", 0.01, 0.55),
        m("Hedges", "linear ft", 0.05, 0),
        m("Trees and shrubs", "each", 1.5, 60),
        pick("Slope", [["Flat", 1], ["Moderate", 1.2], ["Steep", 1.5]]),
        yes("Haul away", 1.1, ask),
      ], ["Remove old sod", "Grade", "Edge beds", "Install landscape fabric"]),
    ],
  },
  {
    match: /plumb/i,
    templates: [
      t("Plumbing repair", ["repair", "leak", "clog", "drain", "hot water", "burst", "service"], "Location, e.g. Kitchen, Basement", [
        pick("Problem", ["Leak", "Clog / slow drain", "No hot water", "Running toilet", "Low pressure", "Other"], ask),
        pick("Fixture", ["Toilet", "Sink / faucet", "Tub / shower", "Water heater", "Sump pump", "Main line", "Other"], ask),
        pick("Pipe material", [["PEX", 1], ["Copper", 1.2], ["PVC / ABS", 1], ["Galvanized", 1.3], ["Cast iron", 1.4]]),
        pick("Pipe size", [["½ in", 1], ["¾ in", 1], ["1 in", 1.1], ["1½ in", 1.15], ["2 in", 1.2], ["3 in", 1.3], ["4 in", 1.4]]),
        m("Pipe to replace", "linear ft", 0.15, 3),
        m("Fittings", "each", 0.25, 6),
        m("Valves", "each", 0.5, 25),
        m("Diagnosis and repair time", "hours", 1, 0),
        pick("Access", [["Open", 1], ["Finished wall or ceiling", 1.4], ["Crawlspace", 1.3], ["Under slab", 2]]),
        yes("Shut-off works"),
        yes("Emergency (today)", 1.5, ask),
      ], ["Snake drain", "Camera inspection", "Replace shut-off", "Patch drywall after"]),
      t("Plumbing install / replace", ["install", "replace", "new", "renovation", "bathroom", "kitchen", "water heater"], "Room, e.g. Main bathroom, Kitchen", [
        multi("Install", ["Toilet", "Sink / faucet", "Tub / shower", "Water heater", "Dishwasher", "Washer hookup", "Sump pump"], ask),
        m("Toilets", "each", 1.5, 15),
        m("Sinks and faucets", "each", 1.5, 15),
        m("Tubs and showers", "each", 6, 40),
        m("Water heaters", "each", 4, 60),
        m("Appliance hookups", "each", 1.5, 25),
        m("New pipe run", "linear ft", 0.15, 3),
        pick("Pipe material", [["PEX", 1], ["Copper", 1.2], ["PVC / ABS", 1]]),
        pick("Access", [["Open", 1], ["Finished wall or ceiling", 1.4], ["Crawlspace", 1.3], ["Under slab", 2]]),
        yes("Customer supplies fixtures", undefined, ask),
        yes("Remove and dispose of old", 1.1),
        yes("Permit needed"),
      ], ["Rough-in", "Shut-off valves", "Pressure test", "Haul away old fixture"]),
    ],
  },
  {
    match: /electric/i,
    templates: [
      t("Electrical service", ["repair", "outlet", "switch", "light", "fixture", "troubleshoot", "service"], "Room, e.g. Kitchen, Garage", [
        multi("Work", ["Outlets / switches", "Light fixtures", "New circuit", "Troubleshooting", "Smoke / CO alarms"], ask),
        m("Outlets and switches", "each", 0.5, 8),
        m("Light fixtures", "each", 1, 5),
        m("New circuits", "each", 2, 60),
        m("Wire run", "linear ft", 0.08, 1.2),
        m("Troubleshooting time", "hours", 1, 0),
        pick("Wire gauge", [["14 AWG", 1], ["12 AWG", 1.05], ["10 AWG", 1.15], ["6 AWG", 1.3]]),
        pick("Walls", [["Open", 1], ["Finished", 1.4]]),
        pick("Home built", [["After 1990", 1], ["1960–1990", 1.1], ["Before 1960", 1.3]], ask),
        yes("Permit and inspection"),
      ], ["Fish wire", "Patch after", "Label panel"]),
      t("Panel / EV charger", ["panel", "ev", "charger", "upgrade", "service upgrade", "generator"], "Location, e.g. Garage, Basement", [
        pick("Panel size now", ["60 A", "100 A", "125 A", "200 A"], ask),
        m("Panel upgrades", "each", 10, 900),
        m("EV chargers", "each", 5, 250),
        m("Panel to charger distance", "linear ft", 0.1, 4),
        pick("Walls", [["Open", 1], ["Finished", 1.4]]),
        yes("Utility disconnect needed"),
        yes("Permit and inspection"),
      ], ["Load calculation", "Grounding upgrade"]),
    ],
  },
  {
    match: /hvac|heating|cooling|furnace|air cond/i,
    templates: [
      t("HVAC repair / maintenance", ["repair", "maintenance", "service", "tune", "not heating", "not cooling"], "Equipment, e.g. Furnace, AC", [
        pick("Service", ["Repair", "Maintenance / tune-up", "Not heating", "Not cooling", "Noise / smell"], ask),
        pick("System", ["Furnace", "Air conditioner", "Heat pump", "Boiler", "Ductless mini-split"], ask),
        pick("Fuel", ["Gas", "Electric", "Oil", "Propane"], ask),
        size("System age", "years", ask),
        m("Diagnosis and repair time", "hours", 1, 0),
        pick("Equipment location", [["Basement / utility room", 1], ["Attic", 1.3], ["Crawlspace", 1.3], ["Rooftop", 1.4]]),
      ], ["Filter", "Clean burners", "Check refrigerant"]),
      t("HVAC replace / install", ["replace", "install", "new", "heat pump", "ductwork"], "Zone, e.g. Main floor, Addition", [
        pick("System", ["Furnace", "Air conditioner", "Heat pump", "Boiler", "Ductless mini-split"], ask),
        size("Home area", "sq ft", ask),
        m("Units to install", "each", 8, 0),
        m("Duct run", "linear ft", 0.2, 8),
        m("Vents and returns", "each", 0.75, 25),
        yes("Existing ducts usable", undefined),
        pick("Equipment location", [["Basement / utility room", 1], ["Attic", 1.3], ["Crawlspace", 1.3], ["Rooftop", 1.4]]),
        yes("Permit needed"),
      ], ["Remove old unit", "Line set", "Thermostat", "Condensate drain"]),
    ],
  },
  {
    match: /drywall|plaster/i,
    templates: [
      t("Drywall", [], "Room, e.g. Basement, Garage", [
        pick("Job", ["New install", "Repair", "Finish only"], ask),
        m("Board area", "sq ft", 0.03, 0.6),
        m("Small patches", "each", 0.75, 5),
        m("Large patches", "each", 2, 20),
        m("Corners", "linear ft", 0.03, 0.5),
        pick("Finish level", [["Level 3", 0.85], ["Level 4", 1], ["Level 5", 1.3]]),
        yes("Texture match", 1.2, ask),
        HEIGHT,
        yes("Water damage", 1.2, ask),
      ], ["Tape and mud", "Sand", "Prime"]),
    ],
  },
  {
    match: /fenc|deck/i,
    templates: [
      t("Fence", ["fence", "gate"], "Run, e.g. Back line, Side yard", [
        pick("Material", [["Wood", 1], ["Vinyl", 1.1], ["Chain-link", 0.7], ["Composite", 1.2]], ask),
        pick("Height", [["4 ft", 0.85], ["6 ft", 1], ["8 ft", 1.25]], ask),
        m("Fence length", "linear ft", 0.35, 35, ask),
        m("Gates", "each", 3, 250, ask),
        pick("Ground", [["Soil", 1], ["Rocky", 1.4], ["Sloped", 1.2]]),
        yes("Remove old fence", 1.2, ask),
        yes("Utility locates booked"),
      ], ["Set posts", "Haul away old fence"]),
      t("Deck", ["deck", "porch", "railing", "stairs"], "Deck, e.g. Back deck", [
        pick("Material", [["Pressure-treated", 1], ["Cedar", 1.1], ["Composite", 1.25]], ask),
        pick("Height", [["Ground level", 1], ["Raised", 1.2], ["Second storey", 1.5]], ask),
        m("Deck area", "sq ft", 0.25, 18, ask),
        m("Stairs", "each", 4, 150),
        m("Railing", "linear ft", 0.5, 30),
        yes("Remove old deck", 1.15, ask),
        yes("Permit needed"),
      ], ["Footings", "Ledger flashing", "Stain or seal"]),
    ],
  },
  {
    match: /concrete|paving|masonry|asphalt|interlock/i,
    templates: [
      t("Concrete / paving", [], "Area, e.g. Driveway, Patio", [
        pick("Project", ["Driveway", "Patio", "Walkway", "Slab / floor", "Steps"], ask),
        m("Area", "sq ft", 0.08, 6, ask),
        pick("Thickness", [["4 in", 1], ["5 in", 1.15], ["6 in", 1.3]], { factorMaterials: true }),
        pick("Finish", [["Broom", 1], ["Exposed aggregate", 1.3], ["Stamped", 1.5]], ask),
        m("Steps", "each", 4, 150),
        yes("Remove old surface", 1.3, ask),
        pick("Access", [["Truck to the site", 1], ["Wheelbarrow only", 1.4]]),
        note("Slope and drainage"),
      ], ["Excavate", "Gravel base", "Forms", "Sealer"]),
    ],
  },
  {
    match: /pressure|power wash|window clean|gutter|exterior clean/i,
    templates: [
      t("Washing / windows / gutters", [], "Side, e.g. Front, Back", [
        multi("Services", ["House wash", "Driveway", "Deck", "Windows", "Gutters"], ask),
        STOREYS,
        m("Surface to wash", "sq ft", 0.004, 0.02),
        m("Windows", "each", 0.15, 0.1, ask),
        m("Gutters", "linear ft", 0.03, 0),
        yes("Heavy staining or moss", 1.3),
      ], ["Soft wash", "Gutter flush", "Screens"], true),
    ],
  },
  {
    match: /.*/,
    templates: [
      t("Repair / handyman", ["repair", "fix", "handyman", "maintenance", "install", "small"], "Area, e.g. Kitchen, Basement", [
        multi("Work", ["Carpentry", "Drywall", "Plumbing", "Electrical", "Painting", "Assembly / install", "Other"], ask),
        m("Estimated time", "hours", 1, 0, { hint: "Your estimate for this area" }),
        pick("Urgency", [["Flexible", 1], ["This week", 1.1], ["Emergency", 1.5]], ask),
        yes("Customer supplies materials", undefined, ask),
        note("Access", ask),
      ], ["Patch and paint", "Replace hardware", "Caulk", "Adjust doors"]),
      t("Renovation", ["renovation", "remodel", "basement", "kitchen", "bathroom", "addition"], "Room, e.g. Kitchen, Basement", [
        multi("Work", ["Demolition", "Framing", "Drywall", "Electrical", "Plumbing", "Flooring", "Finishing", "Paint"], ask),
        size("Floor area", "sq ft", ask),
        m("Demolition bins", "each", 3, 450),
        m("Framing", "linear ft of wall", 0.3, 6),
        m("Drywall", "sq ft", 0.03, 0.6),
        m("Flooring", "sq ft", 0.04, 0),
        pick("Condition", [["Good", 1], ["Fair", 1.15], ["Poor", 1.35]]),
        yes("Permit needed"),
        note("Access", ask),
      ], ["Design and drawings", "Permit", "Clean-up and disposal"]),
    ],
  },
];

/** The starting walkthrough for a trade: its parts merged, each question once (the first part's wording wins). */
export function presetWalkthrough(trade: string): WalkTemplate {
  const parts = structuredClone((PRESETS.find((p) => p.match.test(trade)) ?? PRESETS[PRESETS.length - 1]).templates);
  const fields = new Map<string, WalkField>();
  for (const t of parts) for (const f of t.fields) if (!fields.has(f.key)) fields.set(f.key, f);
  return {
    key: "walkthrough",
    name: "Walkthrough",
    fields: [...fields.values()],
    tasks: [...new Set(parts.flatMap((t) => t.tasks))],
    areaHint: parts[0].areaHint,
    ...(parts.every((t) => t.standard) ? { standard: true } : {}),
  };
}
