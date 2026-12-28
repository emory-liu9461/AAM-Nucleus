import {
  pgTable,
  pgEnum,
  uuid,
  text,
  integer,
  real,
  boolean,
  numeric,
  timestamp,
  date,
  index,
  jsonb,
  primaryKey,
  uniqueIndex,
  customType,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** Raw bytes (project photos are stored in the database, no extra file service needed). */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

/*
 * Every business-owned table carries businessId. Money is stored as integer cents.
 * Adding a new business = inserting one row in `businesses`; everything else scopes to it.
 */

/**
 * The job description a worker builds before quoting: what the customer wants, area by area, with
 * quantities, plus finishes, site conditions and what's not included. New quotes start from it.
 */
/** Suggestions on a request, and what the team dismissed. */
export type LeadHints = {
  jobs?: string[]; // separate jobs the AI found in the customer's messages (2 or more)
  jobsAt?: string;
  jobsDismissed?: boolean; // "It's one job"
  notDuplicates?: string[]; // other request ids the team said aren't duplicates
  splitFrom?: string; // the request number this one was split off
  mergedFrom?: string[]; // request numbers merged into this one
};

export type JobScope = {
  summary?: string; // what the customer wants, in a sentence or two
  areas: {
    name: string;
    // Answers to the business's walkthrough questions for this area (snapshotted labels), e.g. Wall area: 420 sq ft.
    measures?: { key: string; label: string; value: string; qty?: number | null; unit?: string; quote?: boolean; hoursPer?: number; materialCost?: number; factor?: number; factorMaterials?: boolean }[];
    tasks: { task: string; qty?: number | null; unit?: string; notes?: string }[];
  }[];
  finishes?: string; // materials, products, colours the customer chose
  conditions?: string; // access, parking, power, repairs found, risks
  exclusions?: string; // what's not included
  ready?: boolean; // the worker marked it ready for the quote
  standard?: boolean; // a standard job the customer's answers cover: quoted on the default rates, no walkthrough
  // Filled from what the customer said (website form, AI chat, texts, emails, voicemail) before anyone walked it.
  // byId is "customer" until someone on the team saves it.
  sources?: string[];
  extractedAt?: string; // last time their messages were read into it
  updatedAt: string;
  byId: string;
  byName: string;
};

/**
 * The walkthrough the owner sets up: what to ask and measure in each area of a job, so the job description
 * fits the trade (for painting: which walls, wall area in sq ft, ceiling, trim, colours). `quote` fields with
 * a number become a labour line on new quotes.
 */
export type WalkField = {
  key: string;
  label: string;
  kind: "number" | "text" | "choice" | "multi" | "yes";
  unit?: string;
  options?: string[];
  quote?: boolean; // a measurement that becomes a quote line
  hoursPer?: number; // labour hours per unit (one worker), for a quote measurement
  materialCost?: number; // material cost per unit, dollars, for a quote measurement
  factors?: Record<string, number>; // pick-one option (or "Yes") -> multiplier on the area's labour, e.g. Major repairs: 1.4
  factorMaterials?: boolean; // the multiplier scales the area's materials too (e.g. concrete thickness)
  hint?: string;
  ask?: boolean; // asked of the customer up front (website form, AI chat, texts)
};
/**
 * The business's walkthrough (one per business: it works in one trade). `standard`: jobs are quoted from the
 * customer's own answers on the default rates, no walkthrough needed (house cleaning: 2,000 sq ft, light clean),
 * once the main measurement is answered.
 */
export type WalkTemplate = { key: string; name: string; services?: string[]; fields: WalkField[]; tasks: string[]; areaHint?: string; standard?: boolean };
export type WalkSetup = { templates?: WalkTemplate[]; fields?: WalkField[]; tasks?: string[]; areaHint?: string; updatedAt?: string }; // templates: the walkthrough (one); fields/tasks/areaHint: older saves

/**
 * Walkthrough times offered to the customer (/v/<token>): they pick one, and it's booked as a site visit
 * with the team (staff or a third-party provider's crew card) chosen when the times were sent.
 */
export type WalkOffer = {
  token: string;
  slots: { start: string; end: string }[];
  team: string[]; // staff member ids who'll walk it
  notes?: string;
  sentAt: string;
  sentById: string;
  sentByName: string;
  via: string[]; // "text", "email", "link"
  picked?: { at: string; slot: number; eventId: string };
  noneWork?: { at: string; note?: string };
};

/** The pre-quote job walk with the customer. `skipped` = quoted without one, with the reason. */
export type JobWalk = { at: string; byId: string; byName: string; covered: string[]; notes?: string; skipped?: string };

/**
 * A job closed out because the customer cancelled part way (after accepting the quote, after the
 * schedule, or during the work). Money collected to date is treated as earned; anything more is agreed.
 */
export type JobCloseout = {
  at: string;
  byId: string;
  byName: string;
  reason: string;
  phase: string; // where the job was: "Quote accepted", "Schedule confirmed", "Work started"
  collected: number; // cents of confirmed payments when it was closed (kept as earned)
  waiting: number; // cents of payments recorded but not confirmed yet
  voided: string[]; // invoice numbers voided at close-out (unpaid bills, balance agreed separately)
  balance: "to_agree" | "agreed";
  agreedAmount?: number; // cents, before tax; 0 = nothing more owed
  agreedAt?: string;
  agreedInvoiceId?: string;
  agreedNote?: string;
  told?: string; // how the customer was told ("text", "email")
};

export const leadStage = pgEnum("lead_stage", [
  "new",
  "contacted",
  "site_visit",
  "estimate_sent",
  "won",
  "lost",
]);

export const leadSource = pgEnum("lead_source", [
  "website",
  "referral",
  "google",
  "facebook",
  "angi",
  "repeat",
  "walk_in",
  "other",
  "phone",
  "instagram",
  "lsa", // Google Local Services Ads (calls/texts to its tracking number)
]);

export const jobStatus = pgEnum("job_status", [
  "scheduled",
  "in_progress",
  "completed",
  "closed", // completed and fully paid
  "cancelled",
]);

export const invoiceStatus = pgEnum("invoice_status", [
  "draft",
  "sent",
  "partial",
  "paid",
  "void",
]);

export const paymentMethod = pgEnum("payment_method", [
  "card",
  "ach",
  "check",
  "cash",
  "financing",
  "etransfer",
  "other",
]);

export const eventType = pgEnum("event_type", [
  "site_visit",
  "job_work",
  "follow_up",
  "other",
  "call",
  // Crew-only time on a job (never shown or texted to the customer): driving, picking up materials, breaks.
  "travel",
  "materials",
  "break",
  "prep",
]);

export const chatStatus = pgEnum("chat_status", ["open", "booked", "handoff", "closed"]);
export const chatChannel = pgEnum("chat_channel", ["web", "sms", "email", "whatsapp", "messenger", "instagram"]);
export const inboxChannel = pgEnum("inbox_channel", ["sms", "email", "whatsapp", "messenger", "instagram"]);
export const socialPostStatus = pgEnum("social_post_status", ["draft", "approved", "scheduled", "publishing", "published", "failed"]);
export const messageAuthor = pgEnum("message_author", ["customer", "assistant", "staff", "system"]);
export const callStatus = pgEnum("call_status", ["ringing", "answered", "missed", "voicemail"]);

// provider = a third party: an outside company (work provider) with a field-app login, like crew.
export const userRole = pgEnum("user_role", ["owner", "manager", "staff", "crew", "provider"]);

/*
 * Logins. Owners see every business; managers and staff only see businesses
 * listed for them in user_businesses. sessionVersion is bumped to sign a user
 * out everywhere (deactivation, password reset).
 */
export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: userRole("role").notNull().default("staff"),
    active: boolean("active").notNull().default(true),
    // Only people with this can send quotes to customers (owners get it by default).
    canSendQuotes: boolean("can_send_quotes").notNull().default(false),
    sessionVersion: integer("session_version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("users_email_idx").on(sql`lower(${t.email})`)],
);

export const businesses = pgTable("businesses", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  trade: text("trade").notNull().default("General Contracting"),
  color: text("color").notNull().default("#2563eb"),
  phone: text("phone"),
  email: text("email"),
  website: text("website"),
  archived: boolean("archived").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  // Website lead capture. formKey is public (it's embedded in your website),
  // so spam is limited by allowedDomains, a honeypot and per-IP rate limiting.
  formKey: text("form_key")
    .notNull()
    .unique()
    .default(sql`replace(gen_random_uuid()::text, '-', '')`),
  formEnabled: boolean("form_enabled").notNull().default(true),
  formHeading: text("form_heading"),
  formServices: text("form_services"), // one per line; shown as a dropdown
  formThankYou: text("form_thank_you"),
  allowedDomains: text("allowed_domains"), // comma/space separated; empty = any
  // The crew checklist every new job starts with (null = the default for the trade).
  checklistTemplate: jsonb("checklist_template").$type<ChecklistTemplate>(),
  // What to ask and measure on the walkthrough, per area (null = the default for the trade).
  walkSetup: jsonb("walk_setup").$type<WalkSetup>(),
  // Public website (site/ app). domain is the bare hostname, e.g. "roofingco.com".
  domain: text("domain").unique(),
  // Path on the shared website preview address (aam-nucleus-site.vercel.app/<sitePath>); null = the slug.
  sitePath: text("site_path").unique(),
  site: jsonb("site").$type<SiteContent>(),
  // AI website assistant: on/off, booking hours and owner-written facts.
  assistant: jsonb("assistant").$type<AssistantSettings>(),
  // Twilio phone number, call forwarding and automatic texting.
  phoneSettings: jsonb("phone_settings").$type<PhoneSettings>(),
  // Email address customers write to, and automatic AI replies.
  emailSettings: jsonb("email_settings").$type<EmailSettings>(),
  // Instant alerts to the owner/team (new leads, bookings, voicemails…).
  alertSettings: jsonb("alert_settings").$type<AlertSettings>(),
  // Ask happy customers for a review when a job is completed.
  reviewSettings: jsonb("review_settings").$type<ReviewSettings>(),
  // Referral rewards: the discount a customer gets on their next job for referring a new one.
  referralSettings: jsonb("referral_settings").$type<ReferralSettings>(),
  // Customer workflow: automatic messages through a job, and the prep guide.
  workflowSettings: jsonb("workflow_settings").$type<WorkflowSettings>(),
  // Quote defaults: worker cost per hour, profit margin, materials price list, terms.
  quoteSettings: jsonb("quote_settings").$type<QuoteSettings>(),
  // Test mode: customer emails and texts go to the owner instead (see lib/test-mode.ts).
  testSettings: jsonb("test_settings").$type<{ on?: boolean; email?: string; phone?: string }>(),
  // Facebook Page + Instagram account this business posts to and gets messages from (token encrypted).
  metaSettings: jsonb("meta_settings").$type<MetaSettings>(),
  // Online payments: Stripe keys (encrypted) and e-Transfer instructions.
  paymentSettings: jsonb("payment_settings").$type<PaymentSettings>(),
  // Marketing autopilot: which automations run, and their messages.
  marketingSettings: jsonb("marketing_settings").$type<MarketingSettings>(),
  outreachSettings: jsonb("outreach_settings").$type<OutreachSettings>(),
  flowSettings: jsonb("flow_settings").$type<FlowSettings>(),
  // Buffer (social scheduling) account this business sends posts to, and the weekly Claude post planner.
  bufferSettings: jsonb("buffer_settings").$type<BufferSettings>(),
  // Sales tax added to invoices (e.g. "HST", "13").
  taxLabel: text("tax_label"),
  taxRate: text("tax_rate"),
});

export const userBusinesses = pgTable(
  "user_businesses",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.businessId] })],
);

export const contacts = pgTable(
  "contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull().default(""),
    email: text("email"),
    phone: text("phone"),
    address: text("address"),
    city: text("city"),
    state: text("state"),
    zip: text("zip"),
    source: leadSource("source").notNull().default("other"),
    smsOptOut: boolean("sms_opt_out").notNull().default(false), // replied STOP
    marketingConsentAt: timestamp("marketing_consent_at", { withTimezone: true }), // ticked "send me offers" (CASL express consent)
    referralCode: text("referral_code").unique(), // their referral link: /f/<form key>?r=<code>
    // A referral partner (realtor, property manager, designer…): set = listed under Referral partners.
    partnerKind: text("partner_kind"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("contacts_business_idx").on(t.businessId)],
);

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    stage: leadStage("stage").notNull().default("new"),
    source: leadSource("source").notNull().default("other"),
    estimatedValue: integer("estimated_value").notNull().default(0),
    notes: text("notes"),
    isTest: boolean("is_test").notNull().default(false), // a pretend customer for trying things out: kept out of stats
    revivedAt: timestamp("revived_at", { withTimezone: true }), // the one "still looking?" check-in (marketing autopilot)
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    // Set when a lost (or won) lead is brought back; it counts as needing attention until its stage changes again.
    reopenedAt: timestamp("reopened_at", { withTimezone: true }),
    // Job number, given when the request comes in; the job made from it keeps the same number.
    number: text("number"),
    // Where a website lead came from: utm tags, landing page, referrer, form name.
    attribution: jsonb("attribution").$type<Attribution>(),
    waitAlertedAt: timestamp("wait_alerted_at", { withTimezone: true }), // "still no reply" alert sent
    // Walking the job with the customer before quoting: who, when, what was covered (or why it was skipped).
    jobWalk: jsonb("job_walk").$type<JobWalk>(),
    // The job description (scope by area, quantities, finishes) built before quoting.
    scope: jsonb("scope").$type<JobScope>(),
    // Walkthrough times sent to the customer to pick from.
    walkOffer: jsonb("walk_offer").$type<WalkOffer>(),
    // Answers from the website intake form (timeline, budget, property, contact preferences…).
    intake: jsonb("intake").$type<Intake>(),
    // Anti-prank check: the customer confirmed (by text or email) that the request, address and visit are theirs.
    contactCheck: jsonb("contact_check").$type<ContactCheck>(),
    // Suggestions: the AI read several separate jobs into it, or it may duplicate another request.
    hints: jsonb("hints").$type<LeadHints>(),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    // The customer who referred this request (their referral link, or picked on the request).
    referredById: uuid("referred_by_id").references(() => contacts.id, { onDelete: "set null" }),
  },
  (t) => [index("leads_business_idx").on(t.businessId)],
);

/**
 * A referral discount: earned by the customer who referred a request once that request becomes a job,
 * put on their next quote (reserved) and used when they accept it. One per referred request.
 */
export const referralRewards = pgTable(
  "referral_rewards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    referrerId: uuid("referrer_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"percent" | "amount">().notNull(),
    value: integer("value").notNull(), // percent, or cents
    status: text("status").$type<"earned" | "reserved" | "used">().notNull().default("earned"),
    quoteId: uuid("quote_id").references(() => quotes.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    usedAt: timestamp("used_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("referral_rewards_lead").on(t.leadId), index("referral_rewards_referrer").on(t.referrerId, t.status)],
);
export type ReferralReward = typeof referralRewards.$inferSelect;

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "restrict" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    // e.g. "J-APC-1001": set automatically by the database when the job is created (see migration 0025).
    number: text("number"),
    status: jobStatus("status").notNull().default("scheduled"),
    // Two checks once the checklist is done: the manager checks the work (reviewed_*), then the owner confirms the job is done (confirmed_*), which completes it.
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewedById: uuid("reviewed_by_id").references(() => users.id, { onDelete: "set null" }),
    reviewNote: text("review_note"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    confirmedById: uuid("confirmed_by_id").references(() => users.id, { onDelete: "set null" }),
    confirmNote: text("confirm_note"),
    // Fully paid: set automatically when the job's invoices cover the contract and are paid (confirmed
    // payments), or by hand (paidManually) for money taken outside Nucleus. Completed + fully paid = Closed.
    paidAt: timestamp("paid_at", { withTimezone: true }),
    paidById: uuid("paid_by_id").references(() => users.id, { onDelete: "set null" }),
    paidManually: boolean("paid_manually").notNull().default(false),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    referralNudgedAt: timestamp("referral_nudged_at", { withTimezone: true }), // marketing: referral reminder sent
    winbackSentAt: timestamp("winback_sent_at", { withTimezone: true }), // marketing: "time for the next one?" offer sent
    contractValue: integer("contract_value").notNull().default(0),
    estimatedCost: integer("estimated_cost").notNull().default(0),
    actualCost: integer("actual_cost").notNull().default(0),
    address: text("address"),
    startDate: date("start_date"),
    endDate: date("end_date"),
    // Closed out because the customer cancelled part way: what was collected and how the balance is settled.
    closeout: jsonb("closeout").$type<JobCloseout>(),
    recurring: jsonb("recurring").$type<Recurring>(), // repeating visits (weekly service)
    // Secret in the customer's project page link (/p/<token>): schedule, prep guide, progress photos.
    portalToken: text("portal_token")
      .notNull()
      .unique()
      .default(sql`replace(gen_random_uuid()::text, '-', '')`),
    // Direct instructions for the crew from the office (shown at the top of the job in the Field app).
    crewInstructions: text("crew_instructions"),
    // This job's own "before we arrive" list for the customer (else the business's, fitted to the job).
    prepGuide: jsonb("prep_guide").$type<string[]>(),
    // Crew hours the work needs (person-hours), when set on the plan; otherwise the quote's labour.
    workHours: numeric("work_hours", { precision: 7, scale: 1 }),
    // The start and end dates were picked by hand: bookings can widen them but never shrink them.
    datesSet: boolean("dates_set").notNull().default(false),
    // The person who runs this job: its schedule, timing and checklist. Can be anyone on the team,
    // including a crew lead (who then manages the job's plan from the Field app).
    managerId: uuid("manager_id").references(() => users.id, { onDelete: "set null" }), // the first of managerIds
    managerIds: uuid("manager_ids").array().notNull().default(sql`'{}'::uuid[]`), // everyone who runs this job
    // The office checked the task list (checklist) and approved it: until then the job can't start.
    checklistApprovedAt: timestamp("checklist_approved_at", { withTimezone: true }),
    checklistApprovedById: uuid("checklist_approved_by_id").references(() => users.id, { onDelete: "set null" }),
    materialsListed: boolean("materials_listed").notNull().default(false), // its pick-up list was made (from the quote)
    // What the customer asked for when they accepted the quote: when to start and the hours the crew works.
    preferredStart: date("preferred_start"),
    preferredFrom: text("preferred_from"), // "08:00"
    preferredTo: text("preferred_to"), // "16:00"
    preferredDays: text("preferred_days").$type<"weekdays" | "any" | "weekends">(),
    preferredNote: text("preferred_note"),
    // The job's crew, picked under Staffing: they're on every task unless unticked there.
    crewIds: uuid("crew_ids").array().notNull().default(sql`'{}'::uuid[]`),
    // Rain forecast on an outdoor job's work days (checked daily): shown on Today until someone looks.
    weatherAlert: text("weather_alert"),
    weatherAlertSeenAt: timestamp("weather_alert_seen_at", { withTimezone: true }),
    weatherCheckedAt: timestamp("weather_checked_at", { withTimezone: true }),
    // The planned schedule goes to the customer to confirm; until then the job is still being planned.
    scheduleSentAt: timestamp("schedule_sent_at", { withTimezone: true }),
    scheduleConfirmedAt: timestamp("schedule_confirmed_at", { withTimezone: true }),
    scheduleReply: text("schedule_reply"), // the change the customer asked for
    scheduleReplyAt: timestamp("schedule_reply_at", { withTimezone: true }),
    // From the customer's project page: notes for the crew (gate code, pets, parking), and a request to move a booked visit.
    customerNotes: text("customer_notes"),
    customerNotesAt: timestamp("customer_notes_at", { withTimezone: true }),
    visitChange: text("visit_change"),
    visitChangeAt: timestamp("visit_change_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("jobs_business_idx").on(t.businessId)],
);

/** What to pick up for a job: one line per material (from the quote, plus anything added), ticked off as it's picked up. */
export const jobMaterials = pgTable(
  "job_materials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    qty: text("qty"), // "4", "2.5"
    unit: text("unit"), // "gal", "sheets"
    note: text("note"), // "Benjamin Moore Hale Navy HC-154, eggshell", "from Home Depot on Main St"
    // Cost per unit in cents (from the quote, or set on the job); qty × this is the line's planned cost.
    unitCost: integer("unit_cost"),
    position: integer("position").notNull().default(0),
    pickedAt: timestamp("picked_at", { withTimezone: true }),
    pickedById: uuid("picked_by_id").references(() => users.id, { onDelete: "set null" }),
    // Asked for by the crew: waits for the office or the job's manager to approve it (it isn't on the
    // list, ticked or costed until then). Approved lines keep who asked and who approved.
    pending: boolean("pending").notNull().default(false),
    requestedById: uuid("requested_by_id").references(() => users.id, { onDelete: "set null" }),
    approvedById: uuid("approved_by_id").references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("job_materials_job_idx").on(t.jobId, t.position)],
);
export type JobMaterial = typeof jobMaterials.$inferSelect;

/** The crew's checklist for a job: set-up, protection, materials, the exact scope, finish. */
export const jobChecklistItems = pgTable(
  "job_checklist_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    section: text("section").notNull().default("Work"),
    label: text("label").notNull(),
    detail: text("detail"), // the specifics: "Benjamin Moore Hale Navy HC-154, eggshell", "north wall of the living room only"
    // The steps under the item (level 3): a list the crew goes through; all of them ticked before the item is checked off.
    steps: text("steps").array().notNull().default(sql`'{}'::text[]`),
    position: integer("position").notNull().default(0),
    doneAt: timestamp("done_at", { withTimezone: true }),
    doneById: uuid("done_by_id").references(() => users.id, { onDelete: "set null" }),
    note: text("note"),
    // The plan: when it's done and by whom (a crew card from Schedule → Crew). Drawn as a Gantt chart.
    startDate: date("start_date"),
    dueDate: date("due_date"),
    assigneeId: uuid("assignee_id").references(() => staffMembers.id, { onDelete: "set null" }), // the first of assigneeIds
    assigneeIds: uuid("assignee_ids").array().notNull().default(sql`'{}'::uuid[]`), // everyone on this item, when picked by hand
    // With nobody picked by hand, the whole job crew does the item, except these (unticked by a manager).
    excludedIds: uuid("excluded_ids").array().notNull().default(sql`'{}'::uuid[]`),
    // Planned as days of the job (1 = the first day, 0 = the day before): the dates follow the job's start date.
    startDay: integer("start_day"),
    endDay: integer("end_day"),
    // Times of day in the business's time zone, "09:00" (30-minute steps): from on the start date, to on the due date.
    startTime: text("start_time"),
    endTime: text("end_time"),
    // Signed off by the crew: doneAt is when they say it was finished; photos show the finished work.
    photoIds: uuid("photo_ids").array().notNull().default(sql`'{}'::uuid[]`),
    // Sent back by the manager at the final check: what to fix.
    returnedAt: timestamp("returned_at", { withTimezone: true }),
    returnedNote: text("returned_note"),
    returnedById: uuid("returned_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("job_checklist_job_idx").on(t.jobId, t.position)],
);
/** A cost on a job: a receipt or invoice (photographed by the crew at a material pickup) or another expense. Cents. */
export const jobCosts = pgTable(
  "job_costs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    kind: text("kind").notNull().default("material"), // material | other
    vendor: text("vendor"),
    amount: integer("amount").notNull().default(0),
    spentOn: date("spent_on"),
    note: text("note"),
    photoIds: uuid("photo_ids").array().notNull().default(sql`'{}'::uuid[]`),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("job_costs_job_idx").on(t.jobId)],
);
export type JobCost = typeof jobCosts.$inferSelect;

export type ChecklistItem = typeof jobChecklistItems.$inferSelect;
export type ChecklistTemplate = { section: string; label: string; detail?: string; steps?: string[] }[];

export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "restrict" }),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
    number: text("number").notNull(),
    description: text("description"),
    status: invoiceStatus("status").notNull().default("draft"),
    amount: integer("amount").notNull(),
    issuedAt: date("issued_at").notNull(),
    dueAt: date("due_at").notNull(),
    subtotal: integer("subtotal"), // before tax (null on older invoices: amount had no tax)
    taxAmount: integer("tax_amount").notNull().default(0),
    taxLabel: text("tax_label"),
    // Secret in the customer's payment link (/pay/<token>).
    payToken: text("pay_token")
      .notNull()
      .unique()
      .default(sql`replace(gen_random_uuid()::text, '-', '')`),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("invoices_business_idx").on(t.businessId)],
);

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(),
    method: paymentMethod("method").notNull().default("card"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    reference: text("reference"), // cheque number, e-Transfer code, note, or "stripe:<session>"
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    // Cash and cheques recorded by someone other than an owner wait for an owner to confirm they were handed in.
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    confirmedById: uuid("confirmed_by_id").references(() => users.id, { onDelete: "set null" }),
  },
  // A Stripe payment ("stripe:<checkout session>") is recorded once, however many times Stripe reports it.
  (t) => [index("payments_business_idx").on(t.businessId), uniqueIndex("payments_stripe_ref").on(t.reference).where(sql`${t.reference} like 'stripe:%'`)],
);

export const scheduleEvents = pgTable(
  "schedule_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "cascade" }),
    // The request a site visit is for (before there's a job).
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    type: eventType("type").notNull().default("other"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    assignee: text("assignee"),
    notes: text("notes"),
    // Multi-day work: the same daily hours (startsAt's time to endsAt's time) for this many
    // days in a row, starting on startsAt's date. endsAt is the end of the last day.
    days: integer("days").notNull().default(1),
    recurring: boolean("recurring").notNull().default(false), // made by the job's recurring plan
    // Bumped on every change so calendar apps replace the old copy of an emailed invite.
    sequence: integer("sequence").notNull().default(0),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    // Booked from the job's checklist (an item with a time and crew); kept in step with it.
    fromChecklist: boolean("from_checklist").notNull().default(false),
  },
  (t) => [index("events_business_idx").on(t.businessId), index("events_start_idx").on(t.startsAt)],
);

/*
 * Crew members (they don't need a Nucleus login). Work assigned to them is emailed as a
 * calendar invite, and calendarToken is the secret in their personal calendar feed URL.
 */
export const staffMembers = pgTable(
  "staff_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    title: text("title"), // e.g. "Crew lead", "Painter"
    phone: text("phone"),
    email: text("email"),
    color: text("color").notNull().default("#2563eb"),
    hourlyCost: integer("hourly_cost"), // what they cost per hour, in cents (wage + burden), for job costing
    notes: text("notes"),
    sendInvites: boolean("send_invites").notNull().default(true),
    // The crew card of an outside work provider (their company's login): see work_providers.
    providerId: uuid("provider_id").references((): AnyPgColumn => workProviders.id, { onDelete: "set null" }),
    active: boolean("active").notNull().default(true),
    calendarToken: text("calendar_token")
      .notNull()
      .unique()
      .default(sql`replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("staff_business_idx").on(t.businessId)],
);

/** Who is working on each schedule event, in what role, and whether their calendar invite went out. */
export const eventStaff = pgTable(
  "event_staff",
  {
    eventId: uuid("event_id")
      .notNull()
      .references(() => scheduleEvents.id, { onDelete: "cascade" }),
    staffId: uuid("staff_id")
      .notNull()
      .references(() => staffMembers.id, { onDelete: "cascade" }),
    role: text("role"), // their role on this job, e.g. "Driver", "Painter", "Crew lead"
    invitedAt: timestamp("invited_at", { withTimezone: true }),
    inviteError: text("invite_error"),
    // Their answer to the booking: "yes" (I'll be there) or "no" (can't make it), with a note.
    response: text("response"),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    responseNote: text("response_note"),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.staffId] }), index("event_staff_staff_idx").on(t.staffId)],
);

/** Editable content for a business's public website. Empty fields fall back to trade defaults. */
export type SiteContent = {
  logo?: string; // brand logo key, e.g. "arcus-painting" ("none" = text name); empty = automatic
  tagline?: string;
  heroHeadline?: string;
  heroSubheadline?: string;
  about?: string;
  yearsInBusiness?: number;
  license?: string;
  insured?: boolean;
  warranty?: string;
  hours?: string;
  primaryCity?: string;
  serviceAreas?: string[];
  services?: { name: string; summary?: string }[];
  reviews?: { name: string; city?: string; text: string; rating?: number; ext?: string }[]; // ext: "google:<id>" / "facebook:<id>" when imported
  reviewImport?: { off?: boolean; minStars?: number; hidden?: string[]; at?: string }; // copy Google + Facebook reviews onto the site (on unless off)
  financing?: string;
  theme?: SiteTheme; // website look; empty = automatic by trade
  guaranteeDays?: number; // satisfaction guarantee ("tell us within N days and we'll make it right"); 0 = none
  // Editable page sections (empty = the defaults in src/lib/site-defaults.ts).
  trustPoints?: { label: string; detail?: string }[];
  priorities?: { title: string; text?: string }[];
  process?: { title: string; text?: string }[];
  sections?: Partial<Record<SiteSectionKey, SiteSectionText>>;
  seo?: { title?: string; description?: string }; // home page title and Google snippet (empty = built from tagline / subheadline)
  social?: Record<string, string>; // channel key (google, facebook, instagram, tiktok…) -> profile URL
  analytics?: { ga4?: string; googleAds?: string; metaPixel?: string };
  // Shown in the privacy policy, terms and footer.
  legal?: { legalName?: string; address?: string; privacyOfficer?: string; privacyEmail?: string; taxNumber?: string };
};

export type SiteTheme = "classic" | "bold" | "fresh" | "elegant" | "modern";
export type SiteSectionKey = "trust" | "services" | "projects" | "process" | "reviews" | "about" | "priorities" | "cta";
export type SiteSectionText = { show?: boolean; eyebrow?: string; title?: string; intro?: string };

export type Intake = {
  marketingConsent?: string; // "yes" = ticked "send me offers and tips"
  timeline?: string;
  frequency?: string; // "One time", "Weekly", "Every 2 weeks", "Every 4 weeks" (businesses offering recurring service)
  startDate?: string; // ideal start date (YYYY-MM-DD), if they picked one
  budgetRange?: string;
  propertyType?: string;
  homeowner?: string;
  contactMethod?: string;
  bestTime?: string;
  preferredDate?: string;
  heardAbout?: string;
  zip?: string;
  address?: string; // the project's street address, as entered on this request
  city?: string; // the project's town
};

export type Attribution = {
  channel?: "embed" | "hosted" | "api" | "site" | "chat";
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmTerm?: string;
  utmContent?: string;
  gclid?: string;
  fbclid?: string;
  page?: string;
  referrer?: string;
  formName?: string;
  ipHash?: string;
};
export type User = typeof users.$inferSelect;
export type Role = (typeof userRole.enumValues)[number];
/** Website chat conversations with the AI assistant. messages is the exact API history (append-only). */
export const chatConversations = pgTable(
  "chat_conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    token: text("token").notNull(), // secret the visitor's browser holds to continue the chat
    channel: chatChannel("channel").notNull().default("web"),
    address: text("address"), // customer's phone (E.164) for texts, or email address for email
    aiPaused: boolean("ai_paused").notNull().default(false), // staff took over
    status: chatStatus("status").notNull().default("open"),
    messages: jsonb("messages").$type<unknown[]>().notNull().default([]),
    userTurns: integer("user_turns").notNull().default(0),
    contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    eventId: uuid("event_id").references(() => scheduleEvents.id, { onDelete: "set null" }),
    attribution: jsonb("attribution").$type<Attribution>(),
    summary: text("summary"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("chat_business_idx").on(t.businessId, t.updatedAt)],
);

/** Every text message and email sent or received, for the Inbox. */
export const inboxMessages = pgTable(
  "inbox_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    channel: inboxChannel("channel").notNull(),
    conversationId: uuid("conversation_id").references(() => chatConversations.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
    direction: text("direction").$type<"in" | "out">().notNull(),
    author: messageAuthor("author").notNull(),
    subject: text("subject"),
    body: text("body").notNull(),
    fromAddr: text("from_addr").notNull(),
    toAddr: text("to_addr").notNull(),
    externalId: text("external_id"), // Twilio message SID or email Message-ID
    status: text("status"), // received, sent, failed
    sentById: uuid("sent_by_id").references(() => users.id, { onDelete: "set null" }),
    // The job/request this message is about (set when sent from a lead or job; replies follow the thread).
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("inbox_conv_idx").on(t.conversationId, t.createdAt), index("inbox_contact_idx").on(t.contactId), index("inbox_lead_idx").on(t.leadId)],
);

/** Phone calls to a business number. */
/** What the business spent on marketing, per month and channel (entered by the owner), for cost per lead and return. */
export const marketingSpend = pgTable(
  "marketing_spend",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    month: text("month").notNull(), // YYYY-MM
    source: text("source").notNull(), // a lead source key: google, facebook, instagram, angi, website, other…
    amount: integer("amount").notNull(), // cents
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("marketing_spend_business_month_idx").on(t.businessId, t.month)],
);

export const calls = pgTable(
  "calls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
    callSid: text("call_sid").notNull().unique(),
    fromNumber: text("from_number").notNull(),
    toNumber: text("to_number").notNull(),
    status: callStatus("status").notNull().default("ringing"),
    durationSec: integer("duration_sec"),
    recordingUrl: text("recording_url"),
    recordingSeconds: integer("recording_seconds"),
    // What the caller said in their voicemail (Twilio transcription).
    transcript: text("transcript"),
    textedBack: boolean("texted_back").notNull().default(false),
    // "out" = placed from Nucleus (Call from Nucleus: rings your phone, then the customer, from the business number).
    direction: text("direction").$type<"in" | "out">().notNull().default("in"),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("calls_business_idx").on(t.businessId, t.createdAt)],
);

/*
 * Quotes: priced from labour and materials plus a profit margin, reviewed and approved by an
 * owner or manager, then shown to the customer (/q/<token>), who can accept it online.
 */
export const quoteStatus = pgEnum("quote_status", ["draft", "approved", "sent", "accepted", "declined"]);

export const quotes = pgTable(
  "quotes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    number: text("number").notNull(),
    status: quoteStatus("status").notNull().default("draft"),
    title: text("title").notNull(),
    scope: text("scope"), // what's included, shown to the customer
    items: jsonb("items").$type<QuoteItems>().notNull(),
    paymentPlan: jsonb("payment_plan").$type<QuotePaymentPlan>(), // deposit, progress payments, balance
    marginType: text("margin_type").$type<"percent" | "amount">().notNull().default("percent"),
    marginValue: text("margin_value").notNull().default("30"), // % of the price, or dollars
    cost: integer("cost").notNull().default(0), // cents: labour + materials + other
    listPrice: integer("list_price").notNull().default(0), // cents: cost + profit, before any discount
    discountType: text("discount_type").$type<"percent" | "amount">().notNull().default("percent"),
    discountValue: text("discount_value").notNull().default("0"),
    discount: integer("discount").notNull().default(0), // cents taken off the list price
    price: integer("price").notNull().default(0), // cents, after the discount, before tax
    includeTax: boolean("include_tax").notNull().default(true),
    taxLabel: text("tax_label"),
    taxAmount: integer("tax_amount").notNull().default(0),
    total: integer("total").notNull().default(0),
    validUntil: date("valid_until"),
    token: text("token")
      .notNull()
      .unique()
      .default(sql`replace(gen_random_uuid()::text, '-', '')`),
    approvedById: uuid("approved_by_id").references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    viewedAt: timestamp("viewed_at", { withTimezone: true }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    declinedAt: timestamp("declined_at", { withTimezone: true }),
    followUps: integer("follow_ups").notNull().default(0), // marketing: follow-ups sent (day 3, 10, 30)
    followUpAt: timestamp("follow_up_at", { withTimezone: true }),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
    // A new price for a job that's already booked: the job's contract changes only once a
    // manager approves it and the customer accepts it.
    revisesJob: boolean("revises_job").notNull().default(false),
    // About how many working days the job takes, shown to the customer. Null = suggested from the labour.
    estimatedDays: integer("estimated_days"),
    // What the customer asked for when they accepted the quote: when to start and the hours the crew works.
    preferredStart: date("preferred_start"),
    preferredFrom: text("preferred_from"), // "08:00"
    preferredTo: text("preferred_to"), // "16:00"
    preferredDays: text("preferred_days").$type<"weekdays" | "any" | "weekends">(),
    preferredNote: text("preferred_note"),
    // Good / Better / Best: upgrades the customer can pick when accepting (priced with this quote's margin and tax).
    options: jsonb("options").$type<QuoteOption[]>(),
    baseOptionName: text("base_option_name"), // what the quote as built is called next to the upgrades, e.g. "Standard"
    chosenOption: integer("chosen_option"),
    // A picture per choice ("-1" = the quote as built, "0"/"1" = upgrades): a photo from the request or an AI preview.
    optionMedia: jsonb("option_media").$type<Record<string, { photo?: string; visual?: string }>>(), // index into options the customer accepted; null = the base quote
    autoDraftedAt: timestamp("auto_drafted_at", { withTimezone: true }), // drafted by Nucleus once the request had enough detail
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("quotes_business_idx").on(t.businessId, t.createdAt), index("quotes_lead_idx").on(t.leadId)],
);

export type LabourKind = "work" | "setup" | "prep" | "pickup" | "cleanup" | "other";
export type QuoteTravel = {
  trips: number; // round trips
  workers: number;
  minutes: number; // driving time each way
  km: number; // each way
  perKm: number; // vehicle cost per km, not counting fuel (wear, insurance, payments), dollars
  rate: number; // crew cost per hour while driving, dollars
  fuelUse?: number; // litres per 100 km
  fuelPrice?: number; // dollars per litre
  to?: string; // the job address the distance was worked out for
  source?: string; // how: "google", "osm", "straight line" or "" when typed in
};
export type QuoteItems = {
  labour: { description: string; workers: number; hours: number; rate: number; kind?: LabourKind }[]; // rate = cost per worker-hour, dollars
  materials: { name: string; unit: string; qty: number; unitCost: number }[]; // dollars
  other: { description: string; amount: number }[]; // dollars
  travel?: QuoteTravel | null; // getting the crew to the job and back: their time plus the vehicle
};
/** An upgrade on a quote: what's added, and the extra cost to you (dollars); the customer sees the full price. */
export type QuoteOption = { name: string; summary: string; cost: number };
/** Payments for a quote, each a share of the total incl. tax; the last one is the balance (whatever is left). */
export type QuotePaymentPlan = { stages: { label: string; percent: number; when: string; invoiceId?: string | null }[]; note?: string };
export type QuoteSettings = {
  paymentPlan?: QuotePaymentPlan; // the default for new quotes
  hourlyCost?: number; // default cost per worker-hour, dollars
  perKm?: number; // vehicle cost per km, not counting fuel (wear, insurance, payments), dollars
  fuelUse?: number; // litres per 100 km
  fuelPrice?: number; // dollars per litre
  startAddress?: string; // where the crew leaves from (the shop or yard), for distances
  startLat?: number | null;
  startLng?: number | null;
  travelMinutes?: number; // usual drive to a job, each way
  marginPercent?: number; // default profit margin, % of the price
  materials?: { name: string; unit: string; unitCost: number }[];
  validDays?: number;
  terms?: string;
  // "Pay over time": an estimated monthly payment on customer quotes (only when the business offers financing).
  financing?: { on?: boolean; apr?: number; months?: number; minTotal?: number; note?: string };
  autoDeposit?: boolean; // invoice the first payment (the deposit) as soon as the customer accepts (default on)
  autoDraft?: boolean; // draft a quote on its own once a request has enough detail (default on); a manager still approves it
};
export type Quote = typeof quotes.$inferSelect;

/** "Mark as replied" / "Mark as not replied" for an item, shared by the whole team (a conversation, call or lead id). */
export const messageHandled = pgTable("message_handled", {
  itemId: uuid("item_id").primaryKey(),
  handledAt: timestamp("handled_at", { withTimezone: true }), // null = marked "not replied"
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** When each team member last read a conversation or call (the Messages page's read / unread). */
export const messageReads = pgTable(
  "message_reads",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    itemId: uuid("item_id").notNull(), // a chat_conversations.id or calls.id
    readAt: timestamp("read_at", { withTimezone: true }), // null = marked unread
  },
  (t) => [primaryKey({ columns: [t.userId, t.itemId] })],
);

export type EmailSettings = {
  inboundAddress?: string; // address that forwards into Nucleus (e.g. hello@yourcompany.com)
  fromAddress?: string; // replies are sent from this address (verified in Postmark)
  fromName?: string;
  aiReplies?: boolean;
  signature?: string;
  blockedSenders?: string[]; // never customers: "someone@x.com" or "@x.com"
};

/** Confirmation that a web request's phone/email (and the address and visit in it) belong to the person who asked. */
export type ContactCheck = {
  status: "pending" | "confirmed" | "denied" | "unsent";
  via?: "text" | "email" | "staff";
  to?: string; // the number or email it went to
  sentAt?: string;
  at?: string; // when they answered (or staff marked it)
  reply?: string; // what they replied, for a denial
  token?: string; // email confirm link
  by?: string; // staff name, when marked by hand
  note?: string; // why it couldn't be sent
};

export type PhoneSettings = {
  number?: string; // the business's Twilio number, E.164 (+15551234567)
  forwardTo?: string[]; // phones that ring for incoming calls, E.164
  ringSeconds?: number;
  whisper?: boolean; // announce "Call for <business>" when you answer
  voicemail?: boolean;
  transcribeVoicemail?: boolean; // Twilio writes out each voicemail (about 5 cents a minute), read into the job description
  missedCallTextBack?: boolean;
  missedCallMessage?: string;
  smsAssistant?: boolean; // AI replies to texts (and WhatsApp messages)
  crewReplyTexts?: boolean; // text the crew on a job when its customer replies (costs a text each; off by default)
  whatsapp?: boolean; // WhatsApp is turned on for this business in Twilio
  whatsappNumber?: string; // the WhatsApp sender, E.164, if it isn't the business number
  blocked?: string[]; // spam protection: numbers whose calls are rejected and texts ignored, E.164
  aiPerDay?: number; // spam protection: most AI replies a day across chat, texts, email and Messenger
  // Tracking numbers: extra Twilio numbers, one per marketing source (Local Services Ads, Google profile,
  // flyers…). Calls and texts to one are handled like the main number but the new lead gets that source.
  trackingNumbers?: { number: string; source: string; label?: string }[];
  confirmLeads?: boolean; // ask website customers to confirm by text/email that the request is theirs (on unless false)
};

/** Page views on the public websites (no cookies; a per-tab session id groups a visit). */
export const siteVisits = pgTable(
  "site_visits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    sessionId: text("session_id").notNull(),
    path: text("path").notNull(),
    source: text("source").notNull(), // google, facebook, direct, referral domain…
    newSession: boolean("new_session").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("visits_business_idx").on(t.businessId, t.createdAt)],
);

/** A connected social/review account (Google Business Profile, Facebook Page, Instagram, YouTube). */
export const socialAccounts = pgTable(
  "social_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(), // google | facebook | instagram | youtube
    externalId: text("external_id").notNull(), // location name, page id, IG user id, YouTube channel id
    name: text("name"),
    accessToken: text("access_token"), // encrypted (AES-256-GCM)
    refreshToken: text("refresh_token"), // encrypted
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    meta: jsonb("meta").$type<Record<string, string>>(),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("social_accounts_unique").on(t.businessId, t.channel)],
);

/**
 * One row per business, channel and day: totals (followers, reviews, rating) and
 * recent activity (views, likes, comments over the last ~28 days), from an API sync
 * or typed in by hand.
 */
export const socialStats = pgTable(
  "social_stats",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(),
    day: date("day").notNull(),
    followers: integer("followers"),
    views: integer("views"),
    likes: integer("likes"),
    comments: integer("comments"),
    reviewsCount: integer("reviews_count"),
    rating: text("rating"), // decimal as text, e.g. "4.8"
    extra: jsonb("extra").$type<Record<string, number>>(), // e.g. Google calls / website clicks
    source: text("source").$type<"api" | "manual">().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("social_stats_day").on(t.businessId, t.channel, t.day)],
);

/** Individual reviews and comments pulled from connected accounts. */
export const socialItems = pgTable(
  "social_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(),
    kind: text("kind").$type<"review" | "comment">().notNull(),
    externalId: text("external_id").notNull(),
    author: text("author"),
    text: text("text"),
    rating: integer("rating"),
    url: text("url"),
    replied: boolean("replied").notNull().default(false),
    postedAt: timestamp("posted_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("social_items_unique").on(t.businessId, t.channel, t.externalId), index("social_items_recent").on(t.businessId, t.postedAt)],
);

/** A review request sent to a customer after a completed job. */
export const reviewRequests = pgTable(
  "review_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(), // used in the tracked review link
    channels: text("channels").notNull(), // "sms,email"
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    clickedAt: timestamp("clicked_at", { withTimezone: true }),
    sites: text("sites"), // review sites they went on to: "google,facebook"
    reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
    // Left on our own review page (when there's no Google/HomeStars link): 1–5 stars and a comment.
    rating: integer("rating"),
    comment: text("comment"),
    ratedAt: timestamp("rated_at", { withTimezone: true }),
    shareOk: boolean("share_ok").notNull().default(false), // the customer agreed we can share it (first name only)
    reusedAt: timestamp("reused_at", { withTimezone: true }), // added to the website and drafted as a post
  },
  (t) => [index("review_requests_business_idx").on(t.businessId, t.sentAt), uniqueIndex("review_requests_job").on(t.jobId)],
);

/*
 * Customer workflow: each message sent to the customer about a job (welcome, schedule,
 * reminder, on the way, progress, completed), shown on their project page and in Nucleus.
 */
export const jobUpdates = pgTable(
  "job_updates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    eventId: uuid("event_id").references(() => scheduleEvents.id, { onDelete: "set null" }),
    kind: text("kind").$type<WorkflowStep | "note">().notNull(),
    note: text("note"), // the progress update text (progress) or internal note
    message: text("message"), // what was sent to the customer
    channels: text("channels"), // "sms,email", empty when nothing could be sent
    error: text("error"),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("job_updates_job_idx").on(t.jobId, t.createdAt)],
);

/** Progress photos for a job, shown to the customer on their project page. */
export const jobPhotos = pgTable(
  "job_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    updateId: uuid("update_id").references(() => jobUpdates.id, { onDelete: "cascade" }),
    // Set when the photo was also added to the website's project gallery.
    websitePhotoId: uuid("website_photo_id").references(() => projectPhotos.id, { onDelete: "set null" }),
    kind: text("kind").notNull().default("progress"), // before (taken before the work starts) | progress | signoff (a checklist item) | receipt
    mime: text("mime").notNull(),
    width: integer("width"),
    height: integer("height"),
    bytes: integer("bytes").notNull(),
    data: bytea("data").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("job_photos_job_idx").on(t.jobId)],
);

export type WorkflowStep = "welcome" | "confirm_schedule" | "scheduled" | "visit_cancelled" | "reminder" | "on_the_way" | "started" | "progress" | "completed" | "invoice";
export type WorkflowMessage = { enabled?: boolean; sms?: boolean; email?: boolean; message?: string };
export type WorkflowSettings = {
  steps?: Partial<Record<WorkflowStep, WorkflowMessage>>;
  prepGuide?: string[]; // "before we arrive" rules shown to the customer
  arrivalWindowMinutes?: number; // crew arrives between start and start + this
  reminderDaysBefore?: number;
  // Quiet updates (default on): progress, schedule changes and repeat reminders go on the customer's
  // project page instead of a text. Texts only when it matters (see lib/workflow.ts).
  quiet?: boolean;
  recurring?: boolean; // the business offers recurring service (weekly, every 2 or 4 weeks)
};

/** A job's repeating visits. Dates are the business's local YYYY-MM-DD; money in cents. */
export type Recurring = {
  every: 1 | 2 | 4; // weeks between visits
  firstDate: string;
  time: string; // "09:00"
  minutes: number;
  perVisit: number;
  billing: "visit" | "month" | "none"; // invoice after each visit, once a month, or by hand
  until?: string; // last day (inclusive); none = ongoing
  staffIds?: string[];
  paused?: boolean;
  stoppedAt?: string;
  skipped?: string[];
  moved?: string[]; // usual days whose visit was moved to another day (kept out of the top-up, like skipped)
  filledTo?: string; // visits are on the schedule up to this day
  billedTo?: string; // visits on or before this day are billed
};

/** Before/after and finished-project photos shown on the business website. */
export const projectPhotos = pgTable(
  "project_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    caption: text("caption"),
    serviceSlug: text("service_slug"),
    areaSlug: text("area_slug"),
    kind: text("kind").$type<"before" | "after" | "photo">().notNull().default("photo"),
    mime: text("mime").notNull(),
    width: integer("width"),
    height: integer("height"),
    bytes: integer("bytes").notNull(),
    data: bytea("data").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    // A before photo and its after photo point at each other; the website shows them as a slider.
    pairId: uuid("pair_id").references((): AnyPgColumn => projectPhotos.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("photos_business_idx").on(t.businessId, t.sortOrder)],
);

export type PaymentSettings = {
  stripeKey?: string; // encrypted secret/restricted key (src/lib/secret-box.ts)
  stripeWebhookSecret?: string; // encrypted webhook signing secret
  stripeAccount?: string; // account name shown in Nucleus
  etransferEmail?: string;
  etransferNote?: string;
  chequePayableTo?: string; // shown on invoices: "Make cheques payable to …"
  chequeAddress?: string; // where to mail cheques
  cashNote?: string; // e.g. "Cash accepted in person; you'll get a receipt."
  instructions?: string; // anything else, e.g. terms or late fees
};

export type AlertSettings = {
  phones?: string[]; // E.164, get a text for each alert
  emails?: string[];
  payment?: boolean; // an invoice paid online
  newLead?: boolean;
  booking?: boolean;
  voicemail?: boolean;
  needsReply?: boolean; // a text/email the AI isn't answering (paused, off or handed off)
  marketing?: boolean; // the marketing autopilot: a post ready to approve, a poor review
  quote?: boolean; // a quote Nucleus drafted, ready to check and approve
};

export type ReferralSettings = {
  enabled?: boolean;
  kind?: "percent" | "amount";
  value?: number; // percent, or dollars
  message?: string; // the thank-you sent when a referral becomes a job: {name} {business} {referred} {reward}
};

export type MarketingSettings = {
  posts?: boolean; // finished job with photos → a post drafted for approval
  reviews?: boolean; // shareable 4–5 star review → website + post draft; 1–3 stars → alert
  referral?: boolean; // 30 days after a job → referral reminder text
  followUps?: boolean; // sent quote with no answer → text day 3, email day 10, text day 30
  winback?: boolean; // ~11 months after a job → offer text
  revive?: boolean; // a request that went quiet for 2 weeks (no quote, no reply) → one check-in text
  reviveMessage?: string;
  summary?: boolean; // monthly marketing summary email to the alert list
  weeklyReview?: boolean; // Monday review: last week's numbers + AI "do this week" list (on unless false)
  referralMessage?: string;
  winbackMessage?: string;
  followUpMessages?: [string?, string?, string?];
  since?: string; // ISO: when the autopilot was first turned on (nothing older is followed up)
  summaryMonth?: string; // "2026-11": the last month summarised
};

export type ReviewSettings = {
  enabled?: boolean;
  link?: string; // Google review page (or HomeStars…)
  facebookLink?: string; // Facebook Page reviews (defaults to the connected Page)
  sms?: boolean;
  email?: boolean;
  message?: string; // {name}, {business}, {link}
  reminderDays?: number; // 0 = no reminder
};

/** App-wide settings editable in Nucleus (e.g. the website project's address). */
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type AssistantSettings = {
  enabled?: boolean;
  timezone?: string; // IANA, e.g. "America/Chicago"
  days?: number[]; // 0 = Sunday … 6 = Saturday
  start?: string; // "09:00"
  end?: string; // "17:00"
  slotMinutes?: number;
  bufferMinutes?: number;
  minNoticeHours?: number;
  afterHoursGapHours?: number; // asked after hours or on a day off: earliest is this long after the next opening
  daysAhead?: number;
  offerCalls?: boolean;
  teamPicksWalkTimes?: boolean; // walkthroughs: only offer times the team ticked (default on)
  walkTimes?: string[]; // ISO starts the team can do a walkthrough
  instructions?: string; // facts and rules from the owner
};

/** Recent attempts (sign-ins, page-view beacons, payment starts) for rate limiting. Old rows are pruned. */
export const rateEvents = pgTable(
  "rate_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull(), // e.g. "login:email:<hash>", "login:ip:<hash>"
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("rate_events_key_idx").on(t.key, t.createdAt)],
);

export type MetaSettings = {
  pageId?: string;
  pageName?: string;
  pageToken?: string; // sealed (src/lib/secret-box.ts)
  igUserId?: string; // Instagram professional account linked to the Page
  igUsername?: string;
  messages?: boolean; // show Facebook/Instagram messages in Messages
  aiReplies?: boolean; // the AI assistant answers them (like texts)
  connectedAt?: string;
};

export type BufferSettings = {
  apiKey?: string; // sealed (src/lib/secret-box.ts)
  organizationId?: string;
  organizationName?: string;
  timezone?: string;
  channels?: { id: string; service: string; name: string }[]; // every channel in the Buffer organization
  channelIds?: string[]; // the ones Nucleus sends posts to
  weekly?: boolean; // Claude plans posts once a week
  perWeek?: number; // posts to plan each week (1–7)
  filler?: boolean; // when there aren't enough job photos, fill the week with tip/checklist/review posts (default on)
  lastRunAt?: string; // ISO
  lastSummary?: string;
  connectedAt?: string;
};

export type SocialNetwork = "facebook" | "instagram" | "google" | "buffer";
/** A simple graphic Nucleus draws for a post (no photo needed): a tip, checklist, myth vs fact or a shared review. */
export type PostCard = { layout: "tip" | "checklist" | "myth" | "quote" | "note"; kicker?: string; headline: string; lines?: string[]; byline?: string };
export type SocialPhoto = { source: "job" | "site"; id: string } | { source: "card"; id: string; card: PostCard };
export type PostMetrics = { views?: number | null; reach?: number | null; likes?: number | null; comments?: number | null; shares?: number | null; saves?: number | null; clicks?: number | null; at: string };
export type SocialResult = { id?: string; url?: string; error?: string; at?: string; scheduled?: boolean; note?: string };

/** A social media post: drafted in Nucleus, approved, then published to Facebook/Instagram or copied to Google. */
export const socialPosts = pgTable(
  "social_posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
    caption: text("caption").notNull().default(""),
    photos: jsonb("photos").$type<SocialPhoto[]>().notNull().default([]),
    networks: jsonb("networks").$type<SocialNetwork[]>().notNull().default([]),
    status: socialPostStatus("status").notNull().default("draft"),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }), // when to publish (null = when someone presses Publish)
    publishedAt: timestamp("published_at", { withTimezone: true }),
    results: jsonb("results").$type<Partial<Record<SocialNetwork, SocialResult>>>().notNull().default({}),
    token: text("token").notNull(), // secret in the public photo links Facebook/Instagram download from
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    approvedById: uuid("approved_by_id").references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    origin: text("origin"), // made by the marketing autopilot: "job" | "review"
    // How it did, per network (read back from Facebook/Instagram in the daily sync).
    metrics: jsonb("metrics").$type<Partial<Record<SocialNetwork, PostMetrics>>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("social_posts_business_idx").on(t.businessId, t.createdAt), uniqueIndex("social_posts_token_idx").on(t.token)],
);
export type SocialPost = typeof socialPosts.$inferSelect;

export type Business = typeof businesses.$inferSelect;
export type Contact = typeof contacts.$inferSelect;
export type Lead = typeof leads.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type Invoice = typeof invoices.$inferSelect;
export type Payment = typeof payments.$inferSelect;
export type ScheduleEvent = typeof scheduleEvents.$inferSelect;
export type StaffMember = typeof staffMembers.$inferSelect;
export type ChatConversation = typeof chatConversations.$inferSelect;
export type InboxMessage = typeof inboxMessages.$inferSelect;
export type Call = typeof calls.$inferSelect;

/*
 * Team chat between the field crew and the back office: one "General" thread per business
 * (no job or request) and one thread per piece of work: the request ("lead:<id>", which the job made
 * from it continues) or, for a job with no request, the job ("job:<id>"). A message can carry one photo (resized in the browser).
 */
export const teamMessages = pgTable(
  "team_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "cascade" }),
    // A job made from a request keeps the request's thread, so the chat runs from the site visit to the end.
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    system: boolean("system").notNull().default(false), // posted by Nucleus (e.g. "Sam was assigned")
    body: text("body").notNull().default(""),
    photo: bytea("photo"),
    photoMime: text("photo_mime"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("team_messages_thread_idx").on(t.businessId, t.jobId, t.createdAt)],
);

/** When each person last read each team chat thread ("biz:<id>" or "job:<id>"). */
export const teamReads = pgTable(
  "team_reads",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    thread: text("thread").notNull(),
    readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.thread] })],
);

/*
 * AI previews: a photo of the customer's home and an AI picture of it after the work, made in the
 * field (or the office) for a request or job. Ticked ones show on the customer's quote as Before/After.
 */
export const workVisuals = pgTable(
  "work_visuals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id").references(() => leads.id, { onDelete: "cascade" }),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "cascade" }),
    prompt: text("prompt").notNull(), // what the work is, in the worker's words
    beforeMime: text("before_mime").notNull(),
    before: bytea("before").notNull(),
    afterMime: text("after_mime"),
    after: bytea("after"),
    error: text("error"),
    onQuote: boolean("on_quote").notNull().default(true),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("work_visuals_lead_idx").on(t.leadId), index("work_visuals_job_idx").on(t.jobId)],
);

/*
 * Photos and a short video from the walkthrough, for the customer's quote. A video is either recorded in the
 * field app (small enough to store, about 60 seconds) or a link to YouTube, Vimeo or Loom.
 */
export const leadMedia = pgTable(
  "lead_media",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    leadId: uuid("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"photo" | "video">().notNull().default("photo"),
    caption: text("caption"),
    mime: text("mime"),
    bytes: integer("bytes").notNull().default(0),
    data: bytea("data"),
    url: text("url"), // a video link instead of a file
    onQuote: boolean("on_quote").notNull().default(true),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("lead_media_lead_idx").on(t.leadId)],
);

/*
 * Change orders: something the customer asked for during the job (or a credit), priced on top of
 * the quote. Crew can propose one from the field app; someone allowed to send quotes sends it, and
 * the customer approves it by typing their name (/co/<token>). Approved ones raise the job's contract
 * value, show on the quote with a revised total, and are added to an invoice when it's created.
 */
export const changeOrderStatus = pgEnum("change_order_status", ["proposed", "sent", "accepted", "declined", "void"]);

export const changeOrders = pgTable(
  "change_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    number: text("number").notNull(), // e.g. "J-APC-1001-CO2"
    title: text("title").notNull(),
    description: text("description"),
    subtotal: integer("subtotal").notNull(), // cents before tax; negative for a credit
    taxAmount: integer("tax_amount").notNull().default(0),
    taxLabel: text("tax_label"),
    amount: integer("amount").notNull(), // cents incl. tax
    status: changeOrderStatus("status").notNull().default("proposed"),
    token: text("token")
      .notNull()
      .unique()
      .default(sql`replace(gen_random_uuid()::text, '-', '')`),
    signedName: text("signed_name"), // what the customer typed to approve it
    declineReason: text("decline_reason"),
    invoiceId: uuid("invoice_id").references(() => invoices.id, { onDelete: "set null" }),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    sentById: uuid("sent_by_id").references(() => users.id, { onDelete: "set null" }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("change_orders_job_idx").on(t.jobId), uniqueIndex("change_orders_number_idx").on(t.businessId, t.number)],
);
export type ChangeOrder = typeof changeOrders.$inferSelect;

/**
 * Work providers: outside companies (subcontractors) who aren't on the crew. They give one price for
 * a job and bring their own people; the customer deals with us and pays us, and we pay them.
 */
export const workProviders = pgTable(
  "work_providers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    company: text("company").notNull(),
    contactName: text("contact_name"),
    trade: text("trade"),
    phone: text("phone"),
    email: text("email"),
    notes: text("notes"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("work_providers_business_idx").on(t.businessId)],
);
export type WorkProvider = typeof workProviders.$inferSelect;

export type ProviderJobStatus = "requested" | "quoted" | "awarded" | "done" | "cancelled";
export type ProviderCrew = { name: string; phone?: string }[];

/**
 * One provider's part in one job: asked for a price on a quote, their price, and once the customer
 * accepts, the job they run (dates, their crew, finished). They see it at /w/<token>, no login.
 */
export const providerJobs = pgTable(
  "provider_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    providerId: uuid("provider_id")
      .notNull()
      .references(() => workProviders.id, { onDelete: "restrict" }),
    quoteId: uuid("quote_id").references(() => quotes.id, { onDelete: "set null" }),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
    status: text("status").$type<ProviderJobStatus>().notNull().default("requested"),
    request: text("request"), // what we asked them to price
    price: integer("price"), // cents, their one price for the work (what we pay them)
    included: text("included"), // what their price covers
    days: integer("days"), // working days they need
    quotedAt: timestamp("quoted_at", { withTimezone: true }),
    usedAt: timestamp("used_at", { withTimezone: true }), // their price went into our quote: it's fixed from then
    crew: jsonb("crew").$type<ProviderCrew>().notNull().default(sql`'[]'::jsonb`),
    doneAt: timestamp("done_at", { withTimezone: true }),
    token: text("token")
      .notNull()
      .unique()
      .default(sql`replace(gen_random_uuid()::text, '-', '')`),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("provider_jobs_quote_idx").on(t.quoteId), index("provider_jobs_job_idx").on(t.jobId)],
);
export type ProviderJob = typeof providerJobs.$inferSelect;

/** Money we paid a provider for a job (recorded by hand: e-Transfer, cheque, cash, bank transfer). */
export const providerPayouts = pgTable(
  "provider_payouts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    providerJobId: uuid("provider_job_id")
      .notNull()
      .references(() => providerJobs.id, { onDelete: "cascade" }),
    amount: integer("amount").notNull(), // cents
    paidOn: date("paid_on").notNull(),
    method: text("method").notNull().default("etransfer"),
    reference: text("reference"),
    costId: uuid("cost_id").references(() => jobCosts.id, { onDelete: "set null" }), // its line in the job's costs
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("provider_payouts_job_idx").on(t.providerJobId)],
);
export type ProviderPayout = typeof providerPayouts.$inferSelect;

/** Daily prospect list (cold outreach to businesses): what to look for and where. */
export type OutreachSettings = {
  enabled?: boolean;
  kinds?: string[]; // what to search for, e.g. "property management company"
  cities?: string[]; // where (defaults to the website's service areas)
  perDay?: number; // new prospects a day (default 12)
  cursor?: number; // rotates through kind × city
  senderName?: string; // who signs the emails
};

/** A business that might hire us, found by the daily scan (Google Places + their own website). */
export const prospects = pgTable(
  "prospects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id").notNull().references(() => businesses.id, { onDelete: "cascade" }),
    placeId: text("place_id").notNull(),
    name: text("name").notNull(),
    kind: text("kind").notNull(), // the search that found them ("property management company")
    category: text("category"), // Google's category
    phone: text("phone"),
    website: text("website"),
    email: text("email"),
    emailSource: text("email_source"), // the page on their own website where the address is published (CASL proof)
    address: text("address"),
    city: text("city"),
    rating: real("rating"),
    reviews: integer("reviews"),
    score: integer("score").notNull().default(0),
    why: text("why"),
    emailSubject: text("email_subject"),
    emailBody: text("email_body"),
    callOpener: text("call_opener"),
    status: text("status").$type<"new" | "emailed" | "called" | "follow_up" | "interested" | "not_interested" | "do_not_contact" | "converted">().notNull().default("new"),
    listDay: text("list_day").notNull(), // YYYY-MM-DD the list it's on
    notes: text("notes"),
    contactedAt: timestamp("contacted_at", { withTimezone: true }),
    followUpOn: text("follow_up_on"),
    contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("prospects_place_idx").on(t.businessId, t.placeId), index("prospects_day_idx").on(t.businessId, t.listDay)],
);
export type Prospect = typeof prospects.$inferSelect;

/** Workflow helpers: saved replies, the morning brief, and the rain check. */
export type FlowSettings = {
  quickReplies?: { label: string; text: string }[];
  brief?: { off?: boolean; sms?: boolean; lastSent?: string };
  weather?: { off?: boolean };
};
