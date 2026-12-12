import { and, asc, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Business } from "@/db/schema";
import { addDays, businessTz, localDay } from "./calendar";
import { emailSettings, postmarkConfigured, postmarkSend } from "./email";

/*
 * Photos: export them (a zip, one folder per job) and a yearly clean-up that erases old ones to keep
 * the database small. The clean-up only erases photos that are more than a year old AND have been
 * exported, and always keeps, per job, its 10 before-and-after photos (the 5 earliest and 5 latest),
 * receipts (tax records) and photos used in social posts. Owners are reminded before it runs.
 */

const { jobPhotos, teamMessages, jobs, businesses, appSettings, users, jobChecklistItems, socialPosts } = schema;
const KEY = "photo_policy";
export const KEEP_PER_JOB = 10; // 5 before + 5 after
export const REMIND_DAYS = [30, 7];

export type PhotoPolicy = {
  erase: boolean; // the yearly clean-up is on
  day: string; // "MM-DD": the clean-up runs on this day each year
  exportedThrough?: string; // yyyy-mm-dd: every photo up to the end of this day has been exported
  lastErased?: string; // yyyy-mm-dd of the last clean-up
  reminded?: string; // "yyyy-mm-dd|30": the last reminder sent (erase date and days before)
};

export async function photoPolicy(): Promise<PhotoPolicy> {
  const [r] = await db.select().from(appSettings).where(eq(appSettings.key, KEY));
  const p = r ? (JSON.parse(r.value) as Partial<PhotoPolicy>) : {};
  return { erase: p.erase ?? true, day: /^\d{2}-\d{2}$/.test(p.day ?? "") ? p.day! : "01-15", exportedThrough: p.exportedThrough, lastErased: p.lastErased, reminded: p.reminded };
}

export async function savePhotoPolicy(p: Partial<PhotoPolicy>) {
  const value = JSON.stringify({ ...(await photoPolicy()), ...p });
  await db.insert(appSettings).values({ key: KEY, value }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
}

/** The next clean-up date on or after `today` (yyyy-mm-dd). */
export function nextEraseDate(p: PhotoPolicy, today: string) {
  const y = +today.slice(0, 4);
  const thisYear = `${y}-${p.day}`;
  // Already ran this year (or the day has passed and it ran): next year.
  if (thisYear < today || (thisYear === today && p.lastErased === today)) return `${y + 1}-${p.day}`;
  return thisYear;
}

/** Photos taken before this day are old enough to erase on that clean-up (a year before it). */
export const eraseCutoff = (eraseDate: string) => `${+eraseDate.slice(0, 4) - 1}${eraseDate.slice(4)}`;

const startOf = (day: string) => new Date(`${day}T00:00:00Z`);

/**
 * A job's before-and-after photos (what the gallery shows and the clean-up keeps): up to 5 "before"
 * photos (the ones taken as before photos, or else its earliest) and its 5 latest. `list` is in
 * time order, receipts left out.
 */
export function beforeAfter<T extends { id: string; kind: string }>(list: T[]) {
  const half = KEEP_PER_JOB / 2;
  const marked = list.filter((x) => x.kind === "before");
  const rest = list.filter((x) => x.kind !== "before");
  const before = marked.length ? marked.slice(0, half) : rest.slice(0, Math.min(half, Math.max(0, rest.length - half)));
  const used = new Set(before.map((x) => x.id));
  const after = rest.filter((x) => !used.has(x.id)).slice(-half);
  return [...before, ...after];
}
export function splitBeforeAfter<T extends { id: string; kind: string }>(list: T[]) {
  const half = KEEP_PER_JOB / 2;
  const marked = list.filter((x) => x.kind === "before");
  const rest = list.filter((x) => x.kind !== "before");
  const before = marked.length ? marked : rest.slice(0, Math.min(half, Math.max(0, rest.length - half)));
  const used = new Set(before.map((x) => x.id));
  return { before, after: rest.filter((x) => !used.has(x.id)) };
}

/**
 * The photos a clean-up on `eraseDate` would erase: older than a year, already exported, not a
 * receipt, not in a social post, and not one of the job's 10 before-and-after photos.
 */
export async function eraseCandidates(eraseDate: string, p: PhotoPolicy) {
  const cutoffDay = eraseCutoff(eraseDate);
  const exportedEnd = p.exportedThrough ? addDays(p.exportedThrough, 1) : null;
  const until = exportedEnd && exportedEnd < cutoffDay ? exportedEnd : cutoffDay;
  const all = await db
    .select({ id: jobPhotos.id, jobId: jobPhotos.jobId, kind: jobPhotos.kind, bytes: jobPhotos.bytes, createdAt: jobPhotos.createdAt })
    .from(jobPhotos)
    .orderBy(asc(jobPhotos.jobId), asc(jobPhotos.createdAt));
  // Each job's before-and-after photos: the 5 earliest and 5 latest of its work photos.
  const keep = new Set<string>();
  const byJob = new Map<string, typeof all>();
  for (const ph of all.filter((x) => x.kind !== "receipt")) byJob.set(ph.jobId, [...(byJob.get(ph.jobId) ?? []), ph]);
  for (const list of byJob.values()) beforeAfter(list).forEach((x) => keep.add(x.id));
  const inPosts = new Set(
    (await db.select({ photos: socialPosts.photos }).from(socialPosts)).flatMap((r) => (r.photos ?? []).filter((x) => x.source === "job").map((x) => x.id)),
  );
  const old = (d: Date) => d < startOf(cutoffDay);
  const photos = all.filter((x) => x.kind !== "receipt" && !keep.has(x.id) && !inPosts.has(x.id) && old(x.createdAt));
  const ready = photos.filter((x) => exportedEnd && x.createdAt < startOf(exportedEnd));
  const chat = await db
    .select({ id: teamMessages.id, bytes: sql<number>`octet_length(${teamMessages.photo})` })
    .from(teamMessages)
    .where(and(isNotNull(teamMessages.photo), lt(teamMessages.createdAt, startOf(until))));
  const chatOld = await db.select({ n: sql<number>`count(*)::int` }).from(teamMessages).where(and(isNotNull(teamMessages.photo), lt(teamMessages.createdAt, startOf(cutoffDay))));
  return {
    cutoffDay,
    erase: ready.map((x) => x.id),
    eraseChat: exportedEnd ? chat.map((c) => c.id) : [],
    bytes: ready.reduce((n, x) => n + x.bytes, 0) + (exportedEnd ? chat.reduce((n, c) => n + Number(c.bytes), 0) : 0),
    notExported: photos.length - ready.length + (chatOld[0]?.n ?? 0) - (exportedEnd ? chat.length : 0),
    kept: keep.size,
  };
}

/** Run the clean-up: erase the candidates and take them off the checklist items that showed them. */
export async function erasePhotos(eraseDate: string, p: PhotoPolicy) {
  const c = await eraseCandidates(eraseDate, p);
  for (let i = 0; i < c.erase.length; i += 500) {
    const ids = c.erase.slice(i, i + 500);
    await db.delete(jobPhotos).where(inArray(jobPhotos.id, ids));
    await db.execute(sql`update job_checklist_items set photo_ids = array(select unnest(photo_ids) except select unnest(${sql.raw(`array[${ids.map((x) => `'${x}'`).join(",")}]::uuid[]`)})) where photo_ids && ${sql.raw(`array[${ids.map((x) => `'${x}'`).join(",")}]::uuid[]`)}`);
  }
  for (let i = 0; i < c.eraseChat.length; i += 500)
    await db.update(teamMessages).set({ photo: null, photoMime: null, body: sql`case when ${teamMessages.body} = '' then '📷 (photo erased in the yearly clean-up)' else ${teamMessages.body} end` }).where(inArray(teamMessages.id, c.eraseChat.slice(i, i + 500)));
  await savePhotoPolicy({ lastErased: eraseDate });
  return { erased: c.erase.length + c.eraseChat.length, bytes: c.bytes, notExported: c.notExported };
}

/** Owners' email addresses, and a business to send from. */
async function owners() {
  const list = await db.select({ email: users.email }).from(users).where(and(eq(users.role, "owner"), eq(users.active, true)));
  const bs = await db.select().from(businesses).where(eq(businesses.archived, false));
  const from = bs.find((b) => emailSettings(b).fromAddress);
  return { emails: list.map((u) => u.email), from };
}

const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** The daily run: reminders 30 and 7 days before, and the clean-up on its day. */
export async function photoCleanupDaily(today: string) {
  const p = await photoPolicy();
  if (!p.erase) return { off: true };
  const date = nextEraseDate(p, today);
  const daysLeft = Math.round((startOf(date).getTime() - startOf(today).getTime()) / 864e5);
  if (date === today && p.lastErased !== today) return { erased: await erasePhotos(today, p) };
  const due = REMIND_DAYS.find((d) => daysLeft <= d && p.reminded !== `${date}|${d}` && !(p.reminded?.startsWith(`${date}|`) && +p.reminded.split("|")[1] <= d));
  if (due === undefined) return { daysLeft };
  const c = await eraseCandidates(date, p);
  const { emails, from } = await owners();
  if (from && postmarkConfigured()) {
    const e = emailSettings(from as Business);
    const text = [
      `Reminder: Nucleus erases old photos once a year. The next clean-up is on ${fmt(date)} (in ${daysLeft} days).`,
      "",
      `It erases job photos taken before ${fmt(c.cutoffDay)}, but only ones you've already exported. Each job keeps its 10 before-and-after photos, and receipts and photos used in social posts are always kept.`,
      c.notExported > 0 ? `${c.notExported} old photos haven't been exported yet, so they'll be kept. Export them first if you want them gone.` : "Everything old has been exported.",
      "",
      "Export your photos (a zip, one folder per job) from Nucleus → Photos & storage, and save the zip to OneDrive.",
    ].join("\n");
    for (const to of emails) await postmarkSend({ from: `"Nucleus" <${e.fromAddress}>`, to, subject: `Photos will be erased on ${fmt(date)}: export them first`, text }).catch((err) => console.error("photo reminder:", err));
  }
  await savePhotoPolicy({ reminded: `${date}|${due}` });
  return { reminded: due, daysLeft };
}

/** For the reminder banner: the clean-up date and days left when it's within 30 days. */
export async function upcomingErase(tz: string) {
  const p = await photoPolicy();
  if (!p.erase) return null;
  const today = localDay(new Date(), tz);
  const date = nextEraseDate(p, today);
  const daysLeft = Math.round((startOf(date).getTime() - startOf(today).getTime()) / 864e5);
  return daysLeft <= REMIND_DAYS[0] ? { date, daysLeft, label: fmt(date), cutoff: fmt(eraseCutoff(date)) } : null;
}

/** Storage used by photos, for the Photos page. */
export async function photoStorage() {
  const [j] = await db.select({ n: sql<number>`count(*)::int`, b: sql<number>`coalesce(sum(${jobPhotos.bytes}),0)::bigint` }).from(jobPhotos);
  const [c] = await db.select({ n: sql<number>`count(*)::int`, b: sql<number>`coalesce(sum(octet_length(${teamMessages.photo})),0)::bigint` }).from(teamMessages).where(isNotNull(teamMessages.photo));
  const [d] = (await db.execute(sql`select pg_database_size(current_database())::bigint as b`)) as unknown as { b: number }[];
  return { jobPhotos: j.n, jobBytes: Number(j.b), chatPhotos: c.n, chatBytes: Number(c.b), database: Number(d?.b ?? 0) };
}

export const mb = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${(b / 1e6).toFixed(1)} MB`);

/** For the export: every photo in a date range, with the names its zip entry is built from (no data). */
export async function exportList(from: string | null, to: string) {
  const end = startOf(addDays(to, 1));
  const jp = await db
    .select({ id: jobPhotos.id, kind: jobPhotos.kind, mime: jobPhotos.mime, at: jobPhotos.createdAt, job: jobs.name, number: jobs.number, biz: businesses.name, assistant: businesses.assistant, jobId: jobs.id })
    .from(jobPhotos)
    .innerJoin(jobs, eq(jobs.id, jobPhotos.jobId))
    .innerJoin(businesses, eq(businesses.id, jobs.businessId))
    .where(and(lt(jobPhotos.createdAt, end), from ? sql`${jobPhotos.createdAt} >= ${startOf(from)}` : sql`true`))
    .orderBy(asc(jobPhotos.createdAt));
  // Which checklist item each sign-off photo belongs to, for its file name.
  const items = jp.length ? await db.select({ label: jobChecklistItems.label, photoIds: jobChecklistItems.photoIds }).from(jobChecklistItems).where(inArray(jobChecklistItems.jobId, [...new Set(jp.map((x) => x.jobId))])) : [];
  const itemOf = new Map(items.flatMap((i) => (i.photoIds ?? []).map((id) => [id, i.label] as const)));
  const chat = await db
    .select({ id: teamMessages.id, mime: teamMessages.photoMime, at: teamMessages.createdAt, body: teamMessages.body, job: jobs.name, number: jobs.number, biz: businesses.name, assistant: businesses.assistant })
    .from(teamMessages)
    .innerJoin(businesses, eq(businesses.id, teamMessages.businessId))
    .leftJoin(jobs, eq(jobs.id, teamMessages.jobId))
    .where(and(isNotNull(teamMessages.photo), lt(teamMessages.createdAt, end), from ? sql`${teamMessages.createdAt} >= ${startOf(from)}` : sql`true`))
    .orderBy(asc(teamMessages.createdAt));
  return { jp: jp.map((x) => ({ ...x, item: itemOf.get(x.id) ?? null })), chat };
}

export const zipSafe = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/\s+/g, " ").trim().slice(0, 80) || "untitled";
export const stamp = (d: Date, b: Pick<Business, "assistant">) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: businessTz(b), year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}${p.minute}`;
};
