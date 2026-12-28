import { and, eq, gte, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business, FlowSettings, Job } from "@/db/schema";
import { addDays, businessTz, fmtTime, localDay, localTime, occurrences } from "./calendar";
import { crewFor } from "./staff";
import { todayQueue } from "./today";
import { alertSettings, notify } from "./alerts";
import { emailSettings, postmarkConfigured, postmarkSend } from "./email";
import { phoneSettings } from "./sms";
import { sendTwilioSms, twilioConfigured } from "./twilio";
import { moneyExact } from "./format";
import { invoicePaidSql } from "./job-paid";
import { geocode } from "./maps";
import { apiBase } from "./test-hooks";

export const flowSettings = (b: Pick<Business, "flowSettings">): FlowSettings => b.flowSettings ?? {};
const appUrl = () => process.env.APP_URL?.replace(/\/$/, "") ?? "";

/* ---------------- Morning brief ---------------- */

/** What the owner reads first thing: today's bookings and crew, what's waiting, money due, weather. */
export async function morningBrief(b: Business) {
  const tz = businessTz(b);
  const today = localDay(new Date(), tz);
  const from = new Date(Date.now() - 40 * 864e5); // multi-day work that started earlier and runs through today
  const to = new Date(Date.now() + 2 * 864e5);
  const events = (await db.select().from(schema.scheduleEvents).where(and(eq(schema.scheduleEvents.businessId, b.id), gte(schema.scheduleEvents.endsAt, from), lt(schema.scheduleEvents.startsAt, to))))
    .flatMap((e) => occurrences(e, tz).filter((o) => o.day === today).map((o) => ({ e, start: o.start, end: o.end })))
    .sort((a, z) => a.start.getTime() - z.start.getTime());
  const crew = await crewFor(events.map((x) => x.e.id));
  const bookings = events.map(({ e, start, end }) => {
    const names = (crew.get(e.id) ?? []).map((c) => c.name.split(" ")[0]);
    return `${fmtTime(start, tz)}–${fmtTime(end, tz)} ${e.title}${names.length ? ` (${names.join(", ")})` : e.type === "job_work" ? " (no crew yet)" : ""}`;
  });
  const queue = await todayQueue(b);
  const overdue = await db.select({ n: sql<number>`count(*)::int`, due: sql<number>`coalesce(sum(${schema.invoices.amount} - ${invoicePaidSql}),0)::int` }).from(schema.invoices)
    .where(and(eq(schema.invoices.businessId, b.id), inArray(schema.invoices.status, ["sent", "partial"] as never), lt(schema.invoices.dueAt, today)));
  const o = overdue[0] ?? { n: 0, due: 0 };
  const weather = await db.select({ name: schema.jobs.name, alert: schema.jobs.weatherAlert }).from(schema.jobs).where(and(eq(schema.jobs.businessId, b.id), inArray(schema.jobs.status, ["scheduled", "in_progress"] as never), sql`${schema.jobs.weatherAlert} is not null`));
  const groups: Record<string, string> = { reply: "Reply", approve: "Approve", schedule: "Schedule", money: "Money", sell: "Sell", watch: "Watch" };
  const lines = [
    `Good morning! ${b.name} for ${new Date(`${today}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" })}.`,
    "",
    bookings.length ? `ON THE SCHEDULE (${bookings.length})\n${bookings.map((l) => `• ${l}`).join("\n")}` : "ON THE SCHEDULE\nNothing booked today.",
    "",
    queue.length ? `WAITING FOR YOU (${queue.length})\n${queue.slice(0, 12).map((q) => `• ${groups[q.group]}: ${q.title}${q.detail ? ` (${q.detail})` : ""}`).join("\n")}${queue.length > 12 ? `\n…and ${queue.length - 12} more` : ""}` : "WAITING FOR YOU\nAll clear.",
    ...(o.n ? ["", `MONEY\n• ${o.n} overdue invoice${o.n === 1 ? "" : "s"}: ${moneyExact(o.due)}`] : []),
    ...(weather.length ? ["", `WEATHER\n${weather.map((w) => `• ${w.name}: ${w.alert}`).join("\n")}`] : []),
  ];
  const sms = `${b.name} today: ${bookings.length} booking${bookings.length === 1 ? "" : "s"}, ${queue.length} waiting for you${o.n ? `, ${moneyExact(o.due)} overdue` : ""}${weather.length ? `, ${weather.length} weather warning${weather.length === 1 ? "" : "s"}` : ""}.`;
  return { today, text: lines.join("\n"), sms, counts: { bookings: bookings.length, waiting: queue.length, overdue: o.n, weather: weather.length } };
}

/** Send the brief once a day, from 6 a.m. local time (the frequent run sends it on time; the daily run catches up). */
export async function sendMorningBriefs(opts: { force?: string } = {}) {
  const out: Record<string, string> = {};
  for (const b of await db.select().from(schema.businesses).where(eq(schema.businesses.archived, false))) {
    const fs = flowSettings(b);
    if (fs.brief?.off) continue;
    const tz = businessTz(b);
    const today = localDay(new Date(), tz);
    if (opts.force !== b.id && (fs.brief?.lastSent === today || Number(localTime(new Date(), tz).slice(0, 2)) < 6)) continue;
    try {
      const brief = await morningBrief(b);
      const s = await alertSettings(b);
      const link = appUrl() ? `${appUrl()}/b/${b.slug}#today` : "";
      const e = emailSettings(b);
      let sent = 0;
      if (s.emails.length && e.fromAddress && postmarkConfigured())
        for (const to of s.emails) {
          await postmarkSend({ from: `"Nucleus · ${b.name.replace(/"/g, "")}" <${e.fromAddress}>`, to, subject: `Today at ${b.name}: ${brief.counts.bookings} booked, ${brief.counts.waiting} waiting`, text: [brief.text, link && `\nOpen Today in Nucleus: ${link}`, "\nTurn this off or get it by text: Settings → Alerts → Morning brief."].filter(Boolean).join("\n") }).then(() => sent++).catch((err) => console.error("brief email", err));
        }
      const fromNum = phoneSettings(b).number;
      if (fs.brief?.sms && s.phones.length && fromNum && twilioConfigured())
        for (const to of s.phones) await sendTwilioSms(fromNum, to, `${brief.sms}${link ? ` ${link}` : ""}`, { automated: true }).then(() => sent++).catch((err) => console.error("brief text", err));
      // Nobody got it: leave today open so the next run tries again.
      if (sent) await db.update(schema.businesses).set({ flowSettings: { ...fs, brief: { ...fs.brief, lastSent: today } } }).where(eq(schema.businesses.id, b.id));
      out[b.slug] = `sent ${sent}`;
    } catch (err) {
      out[b.slug] = `error: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  return out;
}

/* ---------------- Weather check ---------------- */

const OUTSIDE = /\b(exterior|outside|outdoor|roof|roofing|shingle|siding|stucco|brick|deck|fence|porch|patio|soffit|fascia|eaves|gutter|driveway|concrete|paving|interlock|landscap|garden|lawn|sod|window install|masonry|chimney|stain)/i;

/** Work done outdoors, judged from the job's name, trade, scope and address-free notes. */
export function isOutdoorJob(b: Pick<Business, "trade">, j: Pick<Job, "name" | "crewInstructions">, scope = "") {
  if (/roof|landscap|paving|fenc|deck|concrete|gutter|siding/i.test(b.trade)) return true;
  return OUTSIDE.test(`${j.name} ${scope} ${j.crewInstructions ?? ""}`);
}

type Day = { day: string; rainChance: number; rainMm: number; low: number; wind: number };

async function forecast(lat: number, lng: number): Promise<Day[]> {
  const base = apiBase("WEATHER_API_BASE", "https://api.open-meteo.com");
  const r = await fetch(`${base}/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lng.toFixed(3)}&daily=precipitation_probability_max,precipitation_sum,temperature_2m_min,wind_speed_10m_max&timezone=auto&forecast_days=4`, { signal: AbortSignal.timeout(8000), cache: "no-store" });
  if (!r.ok) throw new Error(`weather HTTP ${r.status}`);
  const j = (await r.json()) as { daily?: { time: string[]; precipitation_probability_max: (number | null)[]; precipitation_sum: (number | null)[]; temperature_2m_min: (number | null)[]; wind_speed_10m_max: (number | null)[] } };
  const d = j.daily;
  if (!d?.time) return [];
  return d.time.map((day, i) => ({ day, rainChance: d.precipitation_probability_max[i] ?? 0, rainMm: d.precipitation_sum[i] ?? 0, low: d.temperature_2m_min[i] ?? 10, wind: d.wind_speed_10m_max[i] ?? 0 }));
}

/** The problems on one day for outdoor work (painting and staining need it warmer). */
export function weatherProblems(d: Day, painting: boolean) {
  const out: string[] = [];
  if (d.rainChance >= 60 && d.rainMm >= 2) out.push(`${d.rainChance}% chance of rain (${Math.round(d.rainMm)} mm)`);
  if (d.low < (painting ? 10 : 0)) out.push(`low of ${Math.round(d.low)}°C${painting ? " (too cold for most exterior paint)" : ""}`);
  if (d.wind >= 45) out.push(`wind up to ${Math.round(d.wind)} km/h`);
  return out;
}

const dayName = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });

/** Outdoor jobs working in the next 3 days: flag bad weather on the job, Today and the alert list. */
export async function weatherCheck(b: Business) {
  if (flowSettings(b).weather?.off) return { checked: 0, flagged: 0 };
  const tz = businessTz(b);
  const today = localDay(new Date(), tz);
  const until = addDays(today, 3);
  const jobs = await db.select().from(schema.jobs).where(and(eq(schema.jobs.businessId, b.id), inArray(schema.jobs.status, ["scheduled", "in_progress"] as never), lte(schema.jobs.startDate, until), gte(sql`coalesce(${schema.jobs.endDate}, ${schema.jobs.startDate})`, today)));
  let checked = 0, flagged = 0;
  const cache = new Map<string, Day[]>();
  for (const j of jobs) {
    if (!j.address?.trim() || !isOutdoorJob(b, j)) continue;
    try {
      // Work days in the window: the plan's dated items, else every day from start to end.
      const items = await db.select({ d: schema.jobChecklistItems.startDate, e: schema.jobChecklistItems.dueDate }).from(schema.jobChecklistItems).where(and(eq(schema.jobChecklistItems.jobId, j.id), isNull(schema.jobChecklistItems.doneAt)));
      const days = new Set<string>();
      for (const it of items) if (it.d) for (let d = it.d; d <= (it.e ?? it.d) && d <= until; d = addDays(d, 1)) if (d >= today) days.add(d);
      if (!days.size) for (let d = j.startDate! > today ? j.startDate! : today; d <= (j.endDate ?? j.startDate!) && d <= until; d = addDays(d, 1)) days.add(d);
      if (!days.size) continue;
      const key = j.address.trim().toLowerCase();
      if (!cache.has(key)) {
        const p = await geocode(j.address).catch(() => null);
        cache.set(key, p ? await forecast(p.lat, p.lng) : []);
      }
      const fc = cache.get(key)!;
      checked++;
      const painting = /paint|stain/i.test(`${b.trade} ${j.name}`);
      const bad = fc.filter((d) => days.has(d.day)).map((d) => ({ d, why: weatherProblems(d, painting) })).filter((x) => x.why.length);
      const alert = bad.length ? bad.map((x) => `${dayName(x.d.day)}: ${x.why.join(", ")}`).join("; ") : null;
      const changed = alert !== j.weatherAlert;
      await db.update(schema.jobs).set({ weatherCheckedAt: new Date(), ...(changed ? { weatherAlert: alert, weatherAlertSeenAt: null } : {}) }).where(eq(schema.jobs.id, j.id));
      if (alert) flagged++;
      if (alert && changed) await notify(b, "booking", { title: `Weather warning: ${j.name}`, detail: `${alert}.\n\nMove the work or let the customer know.`, path: `/b/${b.slug}/jobs/${j.id}#weather` });
    } catch (err) {
      console.error("weather check", j.id, err);
    }
  }
  return { checked, flagged };
}

export async function weatherCheckAll() {
  const out: Record<string, { checked: number; flagged: number } | string> = {};
  for (const b of await db.select().from(schema.businesses).where(eq(schema.businesses.archived, false))) out[b.slug] = await weatherCheck(b).catch((e) => String(e));
  return out;
}
