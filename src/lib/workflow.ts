import { randomBytes } from "node:crypto";
import { and, asc, eq, gte, inArray, isNotNull, lt, notInArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, Contact, Job, JobScope, ScheduleEvent, WorkflowMessage, WorkflowSettings, WorkflowStep } from "@/db/schema";
import { CREW_ONLY_TYPES, addDays, atLocal, businessTz, isCrewOnly, fmtTime, localDay, occurrences, whenLabel } from "./calendar";
import { crewFor } from "./staff";
import { emailSettings, postmarkConfigured, sendBusinessEmail } from "./email";
import { phoneSettings, sendBusinessSms } from "./sms";
import { toE164, twilioConfigured } from "./twilio";
import { reviewLinkFor, reviewSettings } from "./reviews";
import { guaranteeDays, guaranteeWithin } from "./site-defaults";
import type { Bill } from "./job-paid";
import { payWaysText } from "./payments";
import { cardPaymentsOn } from "./stripe";
import { fmtDue, moneyExact } from "./format";
import { referralLink, rewardFor, rewardText } from "./referrals";
import { customerJobTitle, defaultJobName, greetingName, jobLabel } from "./names";

/*
 * Customer workflow: what the customer hears from the business through a job.
 *   welcome    – the job is booked (lead marked Won): project page link + how to prepare
 *   scheduled  – work is put on the schedule or moved: dates, arrival window, who's coming
 *   reminder   – the day before (daily job)
 *   on_the_way – button in Nucleus when the crew heads out
 *   started    – work has started: one email or text (email first) with the link to follow progress
 *   progress   – an update with photos, posted from Nucleus
 *   completed  – job marked Completed: thank-you, photos, review link
 * Every message links to the customer's project page (/p/<token>).
 *
 * Quiet updates (on by default) save texts and don't spam the customer: the project page shows the
 * job's progress live (checklist, photos, schedule), so we text only when it matters:
 *   - welcome (the link), on_the_way and completed: always
 *   - scheduled: the first time the job is scheduled, then only changes to work in the next 2 days
 *   - visit_cancelled: only work in the next 2 days
 *   - reminder: only before the first visit
 *   - started: always, once, by email (or text if there's no email): the link to follow the job
 *   - progress: only if "Also text/email the customer" is ticked when posting
 * Anything not texted is still shown on the project page ("Updates").
 */

const { jobs, contacts, jobUpdates, scheduleEvents, reviewRequests, businesses } = schema;

export const STEPS: { key: WorkflowStep; title: string; when: string; placeholders: string }[] = [
  { key: "welcome", title: "Job booked", when: "When a lead is marked Won (the job is created)", placeholders: "{name} {business} {job} {link}" },
  { key: "confirm_schedule", title: "Confirm the schedule", when: "When you send the planned schedule (dates and daily hours) for the customer to confirm, from the job's plan", placeholders: "{name} {business} {job} {dates} {hours} {link}" },
  { key: "scheduled", title: "Work scheduled", when: "When work for the job is put on the schedule, or the time changes", placeholders: "{name} {business} {job} {dates} {arrival} {crew} {link}" },
  { key: "visit_cancelled", title: "Visit cancelled", when: "When scheduled work for the job is deleted (before it happens)", placeholders: "{name} {business} {job} {dates} {phone} {link}" },
  { key: "reminder", title: "Day-before reminder", when: "The day before the crew arrives (sent each morning)", placeholders: "{name} {business} {job} {dates} {arrival} {crew} {link}" },
  { key: "on_the_way", title: "On our way", when: "When you press “On our way” on a job", placeholders: "{name} {business} {crew} {eta} {link}" },
  { key: "started", title: "Job started", when: "Once, when work starts: the first work day begins, the crew ticks off the first checklist item, or the job is set to In progress. Sent by email, or by text if there's no email.", placeholders: "{name} {business} {job} {link}" },
  { key: "progress", title: "Progress update", when: "When you post an update (with photos) on a job", placeholders: "{name} {business} {job} {update} {link}" },
  { key: "completed", title: "Job completed", when: "When the job is marked Completed", placeholders: "{name} {business} {job} {link} {invoice_line} {invoice} {amount} {pay_link} {review_link} {guarantee_line} {referral_link} {referral_line}" },
  { key: "invoice", title: "Final invoice", when: "When the job is marked Completed, whatever of the contract isn't billed yet goes on a final invoice (due in 15 days). Its number, amount and link to view and pay go in the Job completed message, and the project page shows it too. This message sends it on its own only when the Job completed message doesn't go out. Off: no invoice is made or sent.", placeholders: "{name} {business} {job} {invoice} {amount} {due} {ways} {pay_link}" },
];

const DEFAULT_MESSAGES: Record<WorkflowStep, string> = {
  welcome: "Hi {name}, thanks for choosing {business}! Your project ({job}) is booked. Follow it on your project page: when we'll be there, how to get ready, and progress with photos as we go: {link}",
  confirm_schedule: "Hi {name}, here's the plan for your {job}: {dates}{hours}. Please confirm it works for you, or ask for a change: {link}",
  scheduled: "Hi {name}, your {job} is scheduled for {dates}. Our crew arrives between {arrival}: {crew}. Details and prep checklist: {link}",
  visit_cancelled: "Hi {name}, our visit for your {job} on {dates} has been cancelled. We'll be in touch to find a new time. Questions? Call us at {phone}. {link}",
  reminder: "Hi {name}, a reminder that {business} arrives tomorrow between {arrival}. Please make sure we can get in and the work areas are clear: {link}",
  on_the_way: "Hi {name}, {crew} from {business} {eta}. See you soon!",
  started: "Hi {name}, we've started work on your {job}! Follow the progress, with photos and updates, on your project page: {link}",
  progress: "Update on your {job}: {update} Photos: {link}",
  invoice: "Hi {name}, here's your invoice {invoice} from {business} for your {job}: {amount}{due}. View and pay {ways}: {pay_link}",
  completed: "Hi {name}, your {job} is complete! Thank you for choosing {business}.{guarantee_line} Photos and details: {link}{invoice_line}{review_line}{referral_line}",
};

/*
 * "Before we arrive" defaults per trade. A rule that starts with "For <kind of work>:" (or "In the <room>:")
 * only shows on jobs that mention it, so an exterior job doesn't ask the customer to move furniture.
 */
const PREP_GUIDES: [RegExp, string[]][] = [
  [/paint|stain|coating/i, [
    "For interior work: Move furniture to the middle of each room (we can help with heavy pieces).",
    "For interior work: Take down pictures, mirrors, curtains and wall hangings in the rooms we're painting.",
    "For interior work: Clear a path to the walls, windows and trim we're working on.",
    "For cabinet painting: Empty the cabinets and drawers, and clear the counters.",
    "In the kitchen: Clear the counters, move small appliances and take everything off the walls and the tops of the cabinets.",
    "In the kitchen: Plan for the kitchen to be out of use while we paint (the stove and sink get covered).",
    "In the bathroom: Take out toiletries, towels, bath mats and the shower curtain, and clear the vanity and shelves.",
    "In the bathroom: Don't shower in that bathroom for a day after we finish, so the steam doesn't spoil the fresh paint.",
    "In the living room: Move electronics, lamps and small furniture out, and tell us if the TV is wall-mounted.",
    "In the bedroom: Strip the beds, clear dressers and nightstands, and empty any closet we're painting inside.",
    "In the bedroom: Plan to air the room out before sleeping in it that night.",
    "In the dining room: Clear the table, sideboard and china cabinet.",
    "In the hallway: Take down photos and keep the floor along the walls and stairs clear.",
    "In the basement: Clear storage at least 3 feet (1 m) away from the walls.",
    "For exterior work: Move patio furniture, planters and grills away from the walls.",
    "For exterior work: Turn off sprinklers the day before, and close windows on the sides we're painting.",
    "For deck or fence staining: Clear everything off the deck and keep it dry the day before.",
    "Make sure we can get in: share the door, lockbox or gate code ahead of time.",
    "Keep pets and children out of the work areas.",
    "Leave a parking spot or driveway space for our van.",
    "For interior work: Expect a mild paint smell: open windows where you can.",
  ]],
  [/clean|janitor|maid/i, [
    "Pick up clutter, toys and clothes so we can reach the surfaces.",
    "Put away valuables, cash and anything fragile.",
    "Tell us about surfaces that need special care (natural stone, antiques, hardwood).",
    "For move-out cleaning: Empty the cupboards, closets, fridge and freezer, and have the power and water on.",
    "For deep cleaning: Clear the counters, stovetop and the tops of furniture.",
    "In the kitchen: Run and empty the dishwasher, clear the sink and put away food left on the counters.",
    "In the bathroom: Put away toiletries and clear the counters, so we can disinfect every surface.",
    "In the bedroom: Leave fresh sheets on the bed if you'd like it made, and pick up clothes from the floor.",
    "In the living room: Tidy away remotes, magazines and toys so we can dust and vacuum everywhere.",
    "For carpet cleaning: Move small furniture and anything on the floor out of the rooms.",
    "For window cleaning: Clear the window sills and move furniture away from the windows.",
    "For office cleaning: Lock away confidential papers and tell us which areas are off limits.",
    "Make sure we can get in: share the door, lockbox or building access ahead of time.",
    "Keep pets secured or out of the rooms we're cleaning.",
    "Leave a parking spot if you can.",
  ]],
  [/roof/i, [
    "Move vehicles out of the driveway and away from the house.",
    "Move patio furniture, grills and planters away from the walls.",
    "Take fragile items off walls and shelves on the top floor (hammering can shake them).",
    "Cover belongings in the attic: some dust can fall through.",
    "For skylights: Clear the space under each skylight.",
    "Keep pets indoors and away from the work area.",
    "Make sure we can use an outdoor power outlet.",
  ]],
  [/landscap|lawn|garden/i, [
    "Unlock gates and let us know any gate codes.",
    "Move vehicles, toys, hoses and furniture out of the work area.",
    "Keep pets indoors while we work.",
    "Mark sprinkler heads, invisible dog fences and anything buried we should avoid.",
    "For planting: Show us (or mark) where each plant should go.",
  ]],
  [/.*/, [
    "Clear the work area of furniture and belongings (we can help with heavy pieces).",
    "In the kitchen: Empty the cabinets and counters, and set up a temporary kitchen elsewhere (coffee maker, microwave) if we're working for more than a day.",
    "In the bathroom: Plan to use another bathroom while we work, and take out toiletries, towels and anything stored under the sink.",
    "In the basement: Clear storage away from the work area and the electrical panel.",
    "For additions or demolition: Expect noise and dust: we seal the work area, but move anything precious out of nearby rooms.",
    "Make sure we can get in: share the door, lockbox or gate code ahead of time.",
    "Keep pets and children away from the work area.",
    "Leave a parking spot or driveway space for our trucks.",
    "Let us know where we can find power and water.",
  ]],
];

export function workflowSettings(b: Pick<Business, "workflowSettings" | "trade">) {
  const w: WorkflowSettings = b.workflowSettings ?? {};
  const step = (k: WorkflowStep): Required<WorkflowMessage> => {
    const s = w.steps?.[k] ?? {};
    // On by default, except "progress" (sent only when you post one, so it's always "on").
    return { enabled: s.enabled ?? true, sms: s.sms ?? true, email: s.email ?? true, message: s.message?.trim() || DEFAULT_MESSAGES[k] };
  };
  return {
    steps: Object.fromEntries(STEPS.map(({ key }) => [key, step(key)])) as Record<WorkflowStep, Required<WorkflowMessage>>,
    prepGuide: w.prepGuide?.length ? w.prepGuide : defaultPrepGuide(b.trade),
    arrivalWindowMinutes: w.arrivalWindowMinutes ?? 30,
    reminderDaysBefore: w.reminderDaysBefore ?? 1,
    quiet: w.quiet ?? true,
  };
}

export const defaultPrepGuide = (trade: string) => PREP_GUIDES.find(([re]) => re.test(trade))![1];

const TRADE_NAMES = ["painting", "cleaning", "roofing", "landscaping", "general"];
/** If the saved prep guide is mostly another trade's defaults (e.g. painting rules on a cleaning business), that trade. */
export function prepGuideFromOtherTrade(b: Pick<Business, "workflowSettings" | "trade">): string | null {
  const saved = b.workflowSettings?.prepGuide;
  if (!saved?.length) return null;
  const mine = defaultPrepGuide(b.trade);
  const norm = (l: string) => l.toLowerCase().replace(/^(?:for|in)\s[^:]{2,40}:\s*/, "").replace(/[^a-z]/g, "");
  const have = new Set(saved.map(norm));
  let best: { name: string; n: number } | null = null;
  PREP_GUIDES.forEach(([, list], i) => {
    if (list === mine) return;
    const n = list.filter((l) => have.has(norm(l))).length;
    if (n >= 3 && (!best || n > best.n)) best = { name: TRADE_NAMES[i], n };
  });
  const mineN = mine.filter((l) => have.has(norm(l))).length;
  return best && (best as { n: number }).n > mineN ? (best as { name: string }).name : null;
}

/** Words that mean a kind of work, so "For exterior work:" also matches a job about siding or a deck. */
const TOPIC_WORDS: [RegExp, RegExp][] = [
  [/\b(interior|inside|indoor)\b/i, /\b(interior|inside|indoor|room|bedroom|living|dining|hall|hallway|kitchen|bath|bathroom|basement|ceiling|stair|staircase|closet|office|condo|apartment|drywall|cabinet)/i],
  [/\b(exterior|outside|outdoor)\b/i, /\b(exterior|outside|outdoor|siding|stucco|brick|deck|fence|porch|soffit|fascia|eaves|garage door|shutters|railing|shed)/i],
  [/\bcabinet/i, /\bcabinet/i],
  [/\b(deck|fence)/i, /\b(deck|fence|stain)/i],
  [/\bmove[- ]?(out|in)\b/i, /\bmove[- ]?(out|in)\b|\bend of lease|\bvacant/i],
  [/\bdeep\b/i, /\bdeep\b|\bspring clean|\bfirst clean/i],
  [/\bcarpet/i, /\bcarpet|\brug|\bupholster/i],
  [/\bwindow/i, /\bwindow/i],
  [/\b(office|commercial)/i, /\b(office|commercial|business|store|retail|clinic)/i],
  [/\bkitchen/i, /\bkitchen/i],
  [/\bbath|washroom/i, /\bbath|washroom|ensuite|en-suite|powder room|lavatory/i],
  [/\bliving/i, /\bliving|family room|great room|\bden\b|lounge/i],
  [/\bbed/i, /\bbed ?room|nursery|guest room|primary suite|master suite|\bkids'? room/i],
  [/\bdining/i, /\bdining/i],
  [/\bhall|stair/i, /\bhall|stair|foyer|entry|entrance|landing/i],
  [/\bbasement/i, /\bbasement|lower level/i],
  [/\b(addition|demolition|demo)\b/i, /\baddition|\bdemo(lition)?\b|\bgut\b|tear[- ]out|renovat/i],
  [/\bskylight/i, /\bskylight/i],
  [/\bplant/i, /\bplant|\bgarden bed|\bflower bed|\bshrub|\btree/i],
];

/** Kinds of work that most jobs could be, shown when the job doesn't say; rooms and specialty work (move-out, deck…) only when it does. */
const BROAD_TOPIC = /\b(interior|inside|indoor|exterior|outside|outdoor)\b/i;

/** A rule's condition ("For exterior work: …" → "exterior work"), or null if it's for every job. */
export function ruleTopic(rule: string): { topic: string; text: string } | null {
  const m = rule.match(/^(?:for|in|on|if)\s+(?:the\s+|an?\s+|any\s+)?([^:]{2,40}?)\s*:\s*(.+)$/i);
  if (!m) return null;
  const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
  const text = cap(m[2].trim());
  // "In the kitchen: …" keeps the room so the customer knows where ("Kitchen: …"); "For exterior work: …" just drops it.
  const room = /^in\s/i.test(rule) ? cap(m[1].trim()) : null;
  return { topic: m[1].trim(), text: room ? `${room}: ${text}` : text };
}

function topicMatches(topic: string, jobText: string) {
  const known = TOPIC_WORDS.find(([t]) => t.test(topic));
  if (known) return known[1].test(jobText);
  // Any other topic: its main words appear in the job ("For pool work:" → "pool").
  const words = topic.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2 && !["work", "jobs", "job", "projects", "project", "the", "and"].includes(w));
  return words.length > 0 && words.some((w) => jobText.toLowerCase().includes(w.replace(/s$/, "")));
}

/** Everything known about what the job is, for matching rules: its name, the request, the job description. */
export function prepJobText(job: Pick<Job, "name">, lead?: { title?: string | null; scope?: JobScope | null; notes?: string | null } | null) {
  const sc = lead?.scope;
  return [job.name, lead?.title, lead?.notes, sc?.summary, sc?.finishes, sc?.conditions, ...(sc?.areas ?? []).flatMap((a) => [a.name, ...a.tasks.map((t) => t.task)])].filter(Boolean).join(" \n ");
}

/**
 * The prep guide for one job: its own list if the office wrote one, else the business's rules with the
 * ones for other kinds of work left out. Conditions are dropped from the wording the customer sees.
 * A rule for a kind of work shows when the job mentions it. A job that doesn't say yet still gets the broad
 * ones (interior, exterior, kitchen), so nothing likely is missed; specialty ones wait until the job mentions them.
 */
export function jobPrepGuide(b: Pick<Business, "workflowSettings" | "trade">, job: Pick<Job, "name" | "prepGuide">, lead?: Parameters<typeof prepJobText>[1]) {
  if (job.prepGuide?.length) return { rules: job.prepGuide, skipped: [] as string[], custom: true };
  const text = prepJobText(job, lead);
  const all = workflowSettings(b).prepGuide.map((r) => ({ r, t: ruleTopic(r) }));
  const known = all.some(({ t }) => t && topicMatches(t.topic, text));
  const rules: string[] = [];
  const skipped: string[] = [];
  for (const { r, t } of all) {
    if (!t) rules.push(r);
    else if (topicMatches(t.topic, text) || (!known && BROAD_TOPIC.test(t.topic))) rules.push(t.text);
    else skipped.push(r);
  }
  return { rules: [...new Set(rules)], skipped, custom: false };
}

/**
 * Suggested lines for this job from the trade's own defaults (room by room) that its list doesn't have yet:
 * e.g. the bathroom lines for a bathroom repaint when the business's saved list has no bathroom rules.
 */
export function prepSuggestions(b: Pick<Business, "workflowSettings" | "trade">, job: Pick<Job, "name" | "prepGuide">, lead?: Parameters<typeof prepJobText>[1]) {
  const current = jobPrepGuide(b, job, lead).rules;
  const fromDefaults = jobPrepGuide({ trade: b.trade, workflowSettings: null }, { name: job.name, prepGuide: null }, lead).rules;
  const norm = (l: string) => l.toLowerCase().replace(/^[a-z ]{2,20}:\s*/, "").replace(/[^a-z]/g, "");
  const have = new Set(current.map(norm));
  return fromDefaults.filter((r) => !have.has(norm(r)));
}
export const defaultMessage = (k: WorkflowStep) => DEFAULT_MESSAGES[k];

const appUrl = () => process.env.APP_URL?.replace(/\/$/, "") ?? "";
export const portalPath = (token: string) => `/p/${token}`;
export const portalUrl = (token: string) => `${appUrl()}${portalPath(token)}`;

/** The schedule entries for a job, oldest first. */
export async function jobEvents(jobId: string) {
  return db.select().from(scheduleEvents).where(and(eq(scheduleEvents.jobId, jobId), notInArray(scheduleEvents.type, [...CREW_ONLY_TYPES]))).orderBy(asc(scheduleEvents.startsAt));
}

/** "Sam (Driver) and Ana (Painter)" – first names only, for customers. */
function crewText(crew: { name: string; role: string | null }[]) {
  const names = crew.map((c) => `${c.name.split(" ")[0]}${c.role ? ` (${c.role})` : ""}`);
  return names.length <= 1 ? names[0] ?? "our crew" : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function arrivalText(b: Business, e: Pick<ScheduleEvent, "startsAt" | "endsAt" | "days">) {
  const tz = businessTz(b);
  const start = occurrences(e, tz)[0].start;
  const end = new Date(start.getTime() + workflowSettings(b).arrivalWindowMinutes * 60000);
  return `${fmtTime(start, tz)} and ${fmtTime(end, tz)}`;
}

function fill(template: string, vars: Record<string, string>) {
  if (vars.job === "project") template = template.replace(/\s*\(\{job\}\)/g, ""); // "Your project (project) is booked"
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? vars[k] : m)).replace(/\s+([.,!?])/g, "$1").trim();
}

type Ctx = { b: Business; job: Job; contact: Contact };

async function context(b: Business, jobId: string): Promise<Ctx | null> {
  const [row] = await db.select({ job: jobs, contact: contacts }).from(jobs).innerJoin(contacts, eq(contacts.id, jobs.contactId)).where(and(eq(jobs.id, jobId), eq(jobs.businessId, b.id)));
  return row ? { b, ...row } : null;
}

/** Text and/or email the customer, log it on the job. Returns the channels used or an error. */
async function deliver(ctx: Ctx, kind: WorkflowStep, text: string, opts: { eventId?: string | null; note?: string | null; userId?: string | null; force?: boolean; oneChannel?: boolean; only?: "sms" | "email"; subject?: string } = {}) {
  const { b, job, contact } = ctx;
  const step = workflowSettings(b).steps[kind];
  const used: string[] = [];
  const problems: string[] = [];
  const phone = toE164(contact.phone);
  const bySms = async () => {
    // Picked by the person sending: that channel, whatever the step's default channels are.
    if ((!step.sms && opts.only !== "sms") || !phone) return;
    if (contact.smsOptOut) problems.push("customer opted out of texts");
    else if (!phoneSettings(b).number || !twilioConfigured()) problems.push("texting isn't set up");
    else {
      const r = await sendBusinessSms(b, phone, text, { contactId: contact.id, author: "system", sentById: opts.userId ?? null });
      if ("error" in r && r.error) problems.push(r.error);
      else used.push("sms");
    }
  };
  const byEmail = async () => {
    if ((!step.email && opts.only !== "email") || !contact.email) return;
    if (!emailSettings(b).fromAddress || !postmarkConfigured()) problems.push("email isn't set up");
    else {
      const title = STEPS.find((s) => s.key === kind)!.title;
      const r = await sendBusinessEmail(b, contact.email, opts.subject ?? `${title}: ${jobLabel(job.name, b.trade)}`, text, { contactId: contact.id, author: "system", sentById: opts.userId ?? null });
      if ("error" in r && r.error) problems.push(r.error);
      else used.push("email");
    }
  };
  if (opts.only === "sms") await bySms();
  else if (opts.only === "email") await byEmail();
  else if (opts.oneChannel) {
    // Email or text, not both: email first (it costs nothing), a text only if the email didn't go.
    await byEmail();
    if (!used.length) await bySms();
  } else {
    await bySms();
    await byEmail();
  }
  if (opts.only === "sms" && !phone) problems.push("the customer has no mobile number");
  else if (opts.only === "email" && !contact.email) problems.push("the customer has no email address");
  else if (!phone && !contact.email) problems.push("the customer has no phone or email");
  const error = used.length ? null : problems.join("; ") || "nothing to send";
  const [row] = await db
    .insert(jobUpdates)
    .values({ businessId: b.id, jobId: job.id, eventId: opts.eventId ?? null, kind, note: opts.note ?? null, message: text, channels: used.join(","), error, createdById: opts.userId ?? null })
    .returning({ id: jobUpdates.id });
  return { id: row.id, channels: used, error };
}

const already = async (jobId: string, kind: WorkflowStep, eventId?: string) => {
  const [r] = await db.select({ id: jobUpdates.id }).from(jobUpdates).where(and(eq(jobUpdates.jobId, jobId), eq(jobUpdates.kind, kind), eventId ? eq(jobUpdates.eventId, eventId) : sql`true`)).limit(1);
  return Boolean(r);
};

/** Did a message of this kind actually go out (text or email) for the job? */
const sentBefore = async (jobId: string, kind: WorkflowStep) => {
  const [r] = await db.select({ id: jobUpdates.id }).from(jobUpdates).where(and(eq(jobUpdates.jobId, jobId), eq(jobUpdates.kind, kind), sql`coalesce(${jobUpdates.channels}, '') <> ''`)).limit(1);
  return Boolean(r);
};
const SOON_MS = 2 * 86400e3;
/** Quiet updates: show it on the project page without texting or emailing the customer. */
async function pageOnly(ctx: Ctx, kind: WorkflowStep, text: string, opts: { eventId?: string | null; userId?: string | null } = {}) {
  const [row] = await db
    .insert(jobUpdates)
    .values({ businessId: ctx.b.id, jobId: ctx.job.id, eventId: opts.eventId ?? null, kind, note: null, message: text, channels: "", error: null, createdById: opts.userId ?? null })
    .returning({ id: jobUpdates.id });
  return { id: row.id, channels: [] as string[], error: null, pageOnly: true };
}

/* ---------- the steps ---------- */

export async function sendWelcome(b: Business, jobId: string, opts: { userId?: string | null; force?: boolean } = {}) {
  const ctx = await context(b, jobId);
  const s = workflowSettings(b).steps.welcome;
  if (!ctx || (!s.enabled && !opts.force) || (!opts.force && (await already(jobId, "welcome")))) return null;
  return deliver(ctx, "welcome", fill(s.message, base(ctx)), opts);
}

/** The planned schedule, for the customer to confirm (or ask for a change) on their project page. */
/** The schedule message the customer gets (from the workflow template), for showing and editing before it's sent. */
export async function scheduleConfirmText(b: Business, jobId: string, plan: { dates: string; hours: string | null }) {
  const ctx = await context(b, jobId);
  return ctx ? fill(workflowSettings(b).steps.confirm_schedule.message, { ...base(ctx), dates: plan.dates, hours: plan.hours ? `, ${plan.hours} each day` : "" }) : "";
}

export async function sendScheduleConfirm(b: Business, jobId: string, plan: { dates: string; hours: string | null }, opts: { userId?: string | null; channel?: "sms" | "email"; text?: string } = {}) {
  const ctx = await context(b, jobId);
  if (!ctx) return { id: null, channels: [] as string[], error: "Job not found" };
  const s = workflowSettings(b).steps.confirm_schedule;
  // The office can rewrite it for this customer before sending (the job page shows the template filled in).
  const text = opts.text?.trim() || fill(s.message, { ...base(ctx), dates: plan.dates, hours: plan.hours ? `, ${plan.hours} each day` : "" });
  // Sent by hand with a channel picked: it goes out that way even if the step is set to the project page only.
  if (!s.enabled && !opts.channel) return pageOnly(ctx, "confirm_schedule", text, { userId: opts.userId });
  return deliver(ctx, "confirm_schedule", text, { userId: opts.userId ?? null, only: opts.channel });
}

/** Work for this job was scheduled or moved. */
export async function sendScheduled(b: Business, eventId: string, opts: { userId?: string | null; changed?: boolean } = {}) {
  const [e] = await db.select().from(scheduleEvents).where(and(eq(scheduleEvents.id, eventId), eq(scheduleEvents.businessId, b.id)));
  if (!e?.jobId || e.endsAt < new Date() || isCrewOnly(e.type)) return null;
  const s = workflowSettings(b).steps.scheduled;
  const ctx = await context(b, e.jobId);
  if (!ctx || !s.enabled || ["completed", "closed", "cancelled"].includes(ctx.job.status)) return null;
  // While the job is still being planned the customer hasn't agreed to dates yet: they get the plan to confirm instead.
  if (!ctx.job.scheduleConfirmedAt) return null;
  const text = fill(s.message, await eventVars(ctx, e));
  const msg = opts.changed ? `Schedule change: ${text}` : text;
  // Quiet updates: text the first schedule, and changes to work in the next 2 days; the rest is on the project page.
  if (workflowSettings(b).quiet && e.startsAt.getTime() - Date.now() > SOON_MS && (await sentBefore(e.jobId, "scheduled"))) return pageOnly(ctx, "scheduled", msg, { eventId, userId: opts.userId });
  return deliver(ctx, "scheduled", msg, { eventId, userId: opts.userId });
}

/** Scheduled work for the job is about to be deleted: tell the customer (only for visits still to come). */
export async function sendVisitCancelled(b: Business, eventId: string, opts: { userId?: string | null } = {}) {
  const [e] = await db.select().from(scheduleEvents).where(and(eq(scheduleEvents.id, eventId), eq(scheduleEvents.businessId, b.id)));
  if (!e?.jobId || e.startsAt < new Date() || isCrewOnly(e.type)) return null;
  const s = workflowSettings(b).steps.visit_cancelled;
  const ctx = await context(b, e.jobId);
  if (!ctx || !s.enabled || ["completed", "closed", "cancelled"].includes(ctx.job.status) || !ctx.job.scheduleConfirmedAt) return null;
  const text = fill(s.message, await eventVars(ctx, e));
  if (workflowSettings(b).quiet && e.startsAt.getTime() - Date.now() > SOON_MS) return pageOnly(ctx, "visit_cancelled", text, { userId: opts.userId });
  return deliver(ctx, "visit_cancelled", text, { userId: opts.userId });
}

export async function sendOnTheWay(b: Business, jobId: string, etaMinutes: number | null, userId: string) {
  const ctx = await context(b, jobId);
  if (!ctx) return { error: "Job not found" };
  const s = workflowSettings(b).steps.on_the_way;
  const tz = businessTz(b);
  // The crew on today's work for this job, if any.
  const today = localDay(new Date(), tz);
  const todays = (await jobEvents(jobId)).find((e) => occurrences(e, tz).some((o) => o.day === today));
  const crew = todays ? (await crewFor([todays.id])).get(todays.id) ?? [] : [];
  const eta = etaMinutes ? `is on the way and should arrive in about ${etaMinutes} minutes` : "is on the way";
  const verb = crew.length > 1 ? eta.replace(/^is /, "are ") : eta;
  return deliver(ctx, "on_the_way", fill(s.message, { ...base(ctx), crew: crew.length ? crewText(crew) : "our crew", eta: verb }), { eventId: todays?.id ?? null, userId });
}

/** Work on the job has started: once, the link to follow its progress (email, or a text if there's no email). */
export async function sendStarted(b: Business, jobId: string, opts: { userId?: string | null } = {}) {
  const s = workflowSettings(b).steps.started;
  const ctx = await context(b, jobId);
  if (!ctx || !s.enabled || ["completed", "closed", "cancelled"].includes(ctx.job.status) || (await already(jobId, "started"))) return null;
  return deliver(ctx, "started", fill(s.message, base(ctx)), { userId: opts.userId ?? null, oneChannel: true });
}

/** The crew started on the job (ticked the first item, or it was set to In progress): In progress + the "started" message. */
export async function workStarted(b: Business, job: Pick<Job, "id" | "status">, userId?: string | null) {
  // Only once the task list is approved (check-offs are refused before that anyway).
  const [ok] = await db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.id, job.id), isNotNull(jobs.checklistApprovedAt)));
  if (!ok) return null;
  if (job.status === "scheduled") await db.update(jobs).set({ status: "in_progress" }).where(eq(jobs.id, job.id));
  if (job.status === "completed" || job.status === "closed" || job.status === "cancelled") return null;
  return sendStarted(b, job.id, { userId }).catch((e) => (console.error("started message:", e), null));
}

/**
 * Jobs whose work started in the last day (their first customer work began, or the first checklist
 * item was ticked) and whose customer hasn't had the "started" message: send it. Older jobs are
 * left alone, so turning this on never messages customers about work that started long ago.
 */
export async function sendStartedMessages(businessId?: string) {
  const rows = await db
    .select({ id: jobs.id, businessId: jobs.businessId })
    .from(jobs)
    .where(
      and(
        sql`${jobs.status} in ('scheduled','in_progress')`,
        businessId ? eq(jobs.businessId, businessId) : sql`true`,
        sql`not exists (select 1 from ${jobUpdates} u where u.job_id = ${jobs.id} and u.kind = 'started')`,
        sql`(
          (select min(e.starts_at) from ${scheduleEvents} e where e.job_id = ${jobs.id} and e.type not in (${sql.join(CREW_ONLY_TYPES.map((t) => sql`${t}`), sql`, `)})) between now() - interval '1 day' and now()
          or (select min(i.done_at) from job_checklist_items i where i.job_id = ${jobs.id}) between now() - interval '1 day' and now()
        )`,
      ),
    )
    .limit(100);
  const cache = new Map<string, Business>();
  let sent = 0;
  for (const r of rows) {
    let b = cache.get(r.businessId);
    if (!b) {
      [b] = await db.select().from(businesses).where(eq(businesses.id, r.businessId));
      if (!b) continue;
      cache.set(b.id, b);
    }
    if (b.archived) continue;
    const res = await sendStarted(b, r.id).catch((e) => (console.error("started message:", e), null));
    if (res) sent++;
  }
  return { sent };
}

export async function sendProgress(b: Business, jobId: string, update: string, userId: string, notify: boolean) {
  const ctx = await context(b, jobId);
  if (!ctx) throw new Error("Job not found");
  const s = workflowSettings(b).steps.progress;
  if (!notify || !s.enabled) {
    const [row] = await db.insert(jobUpdates).values({ businessId: b.id, jobId, kind: "progress", note: update, message: null, channels: "", createdById: userId }).returning({ id: jobUpdates.id });
    return { id: row.id, channels: [] as string[], error: null };
  }
  return deliver(ctx, "progress", fill(s.message, { ...base(ctx), update: update.replace(/[.!?]?$/, (m) => m || ".") }), { note: update, userId });
}

/** Job marked Completed: thank-you + review link (this replaces the separate review request). */
/** The completed message's invoice: its number, amount, due date and link to view and pay. */
function billVars(b: Business, bill: Bill | undefined) {
  if (!bill || bill.left <= 0) return { invoice: "", amount: "", due: "", pay_link: "", ways: "" };
  return { invoice: bill.inv.number, amount: moneyExact(bill.left), due: bill.inv.dueAt ? `, due ${fmtDue(bill.inv.dueAt)}` : "", pay_link: `${appUrl()}/pay/${bill.inv.payToken}`, ways: payWaysText(b, cardPaymentsOn(b)) };
}

export async function sendCompleted(b: Business, jobId: string, opts: { userId?: string | null; bill?: Bill } = {}) {
  const s = workflowSettings(b).steps.completed;
  const ctx = await context(b, jobId);
  if (!ctx || !s.enabled || (await already(jobId, "completed"))) return null;
  // Always ask for a review: the tracked link goes to the business's review page (Google and/or Facebook),
  // or, with none set, to our own page where they leave stars and a comment.
  const r = reviewSettings(b);
  const [existing] = await db.select({ token: reviewRequests.token }).from(reviewRequests).where(eq(reviewRequests.jobId, jobId));
  const token = existing?.token ?? randomBytes(9).toString("base64url");
  const reviewLink = reviewLinkFor(r, token);
  const where = r.sites.map((x) => x.label).join(" or ");
  const referral = await referralLink(b, ctx.contact);
  const days = guaranteeDays(b);
  const bv = billVars(b, opts.bill);
  const vars = {
    ...bv,
    invoice_line: bv.invoice ? ` Your invoice ${bv.invoice} for ${bv.amount}${bv.due} is ready. View and pay ${bv.ways}: ${bv.pay_link}` : "",
    ...base(ctx),
    review_link: reviewLink,
    review_line: reviewLink ? ` If you're happy with the work, a quick review${where ? ` on ${where}` : ""} helps a local business a lot: ${reviewLink}` : "",
    guarantee_line: days ? ` If anything isn't right, tell us within ${guaranteeWithin(days)} and we'll make it right.` : "",
    referral_link: referral ?? "",
    referral_line: referral ? ` Know someone who needs a hand? Send them your link and you'll get ${rewardText(rewardFor(b))} your next job: ${referral}` : "",
  };
  // Older wording put the invoice mid-sentence ("Photos and details{invoice_line}: {link}"): it now follows the link.
  const template = s.message.replace("{invoice_line}: {link}", ": {link}{invoice_line}");
  let msg = fill(template, vars);
  if (bv.invoice && !/\{(invoice_line|pay_link)\}/.test(template)) msg += vars.invoice_line;
  if (reviewLink && !/\{review_(link|line)\}/.test(s.message)) msg += ` Leave us a review: ${reviewLink}`;
  if (referral && !/\{referral_(link|line)\}/.test(s.message)) msg += vars.referral_line;
  const subject = bv.invoice ? `Job completed: ${jobLabel(ctx.job.name, b.trade)} · invoice ${bv.invoice}` : undefined;
  const sent = await deliver(ctx, "completed", msg, { userId: opts.userId, subject, note: bv.invoice || null });
  // Track the review link like a review request, so clicks and the reminder still work.
  if (reviewLink && sent.channels.length) {
    await db.insert(reviewRequests).values({ businessId: b.id, jobId, contactId: ctx.contact.id, token, channels: sent.channels.join(",") }).onConflictDoNothing();
  }
  return sent;
}

/**
 * Job completed: send the customer the bill's link on its own (text and/or email, as set for the
 * step). afterCompleted makes the final bill first and picks which one to send. Once per job.
 */
export async function sendFinalInvoice(b: Business, jobId: string, bill: Bill | undefined, opts: { userId?: string | null } = {}) {
  const s = workflowSettings(b).steps.invoice;
  if (!bill || bill.left <= 0 || !s.enabled) return null;
  const ctx = await context(b, jobId);
  if (!ctx || (await already(jobId, "invoice"))) return null;
  const text = fill(s.message, { ...base(ctx), ...billVars(b, bill) });
  return deliver(ctx, "invoice", text, { userId: opts.userId ?? null, note: bill.inv.number });
}

/** Daily: remind customers whose crew arrives in N days (default tomorrow). Once per schedule entry. */
export async function sendReminders() {
  const list = await db.select().from(businesses).where(eq(businesses.archived, false));
  let sent = 0;
  for (const b of list) {
    const w = workflowSettings(b);
    if (!w.steps.reminder.enabled) continue;
    const tz = businessTz(b);
    const target = addDays(localDay(new Date(), tz), w.reminderDaysBefore);
    const from = atLocal(target, "00:00", tz);
    const to = atLocal(addDays(target, 1), "00:00", tz);
    const events = await db.select().from(scheduleEvents).where(and(eq(scheduleEvents.businessId, b.id), gte(scheduleEvents.startsAt, from), lt(scheduleEvents.startsAt, to), sql`${scheduleEvents.jobId} is not null`, notInArray(scheduleEvents.type, [...CREW_ONLY_TYPES])));
    for (const e of events) {
      if (await already(e.jobId!, "reminder", e.id)) continue;
      const ctx = await context(b, e.jobId!);
      if (!ctx || ["completed", "closed", "cancelled"].includes(ctx.job.status) || !ctx.job.scheduleConfirmedAt) continue;
      // Quiet updates: remind before the first visit only (the project page has the rest).
      if (w.quiet && (await sentBefore(e.jobId!, "reminder"))) continue;
      await deliver(ctx, "reminder", fill(w.steps.reminder.message, await eventVars(ctx, e)), { eventId: e.id });
      sent++;
    }
  }
  return { sent };
}

/* ---------- message variables ---------- */

function base(ctx: Ctx) {
  // "your Kitchen repaint", or the trade default ("your painting job") when the job has no real name.
  return { name: greetingName(ctx.contact), business: ctx.b.name, job: customerJobTitle(ctx.job.name) || defaultJobName(ctx.b.trade).toLowerCase(), link: portalUrl(ctx.job.portalToken), phone: ctx.b.phone ?? "" };
}

async function eventVars(ctx: Ctx, e: ScheduleEvent) {
  const crew = (await crewFor([e.id])).get(e.id) ?? [];
  const tz = businessTz(ctx.b);
  const when = whenLabel(e, tz).replace(/, \d{1,2}:\d{2}.*$/, "");
  return { ...base(ctx), dates: when, arrival: arrivalText(ctx.b, e), crew: crew.length ? crewText(crew) : "our crew" };
}

/** For the Jobs view: which steps already went out for each job. */
export async function stepsSent(jobIds: string[]) {
  const map = new Map<string, { kind: string; channels: string | null; error: string | null; createdAt: Date }[]>();
  if (!jobIds.length) return map;
  const rows = await db.select({ jobId: jobUpdates.jobId, kind: jobUpdates.kind, channels: jobUpdates.channels, error: jobUpdates.error, createdAt: jobUpdates.createdAt }).from(jobUpdates).where(inArray(jobUpdates.jobId, jobIds)).orderBy(asc(jobUpdates.createdAt));
  for (const r of rows) map.set(r.jobId, [...(map.get(r.jobId) ?? []), r]);
  return map;
}
