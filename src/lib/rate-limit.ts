import { createHash } from "node:crypto";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import { db, schema } from "@/db";

/*
 * Simple database-backed rate limiting (works across serverless instances).
 *   if (!(await allow("login:ip:" + ip, 30, 15))) -> too many
 * Keys are hashed so no email or IP address is stored.
 */
const { rateEvents } = schema;
const hashKey = (k: string) => createHash("sha256").update(`${process.env.AUTH_SECRET ?? ""}:rate:${k}`).digest("hex").slice(0, 40);

/** Count recent events for this key; true if under the limit (the event is recorded when `record` is true). */
export async function allow(key: string, max: number, windowMinutes: number, record = true) {
  const k = hashKey(key);
  const since = new Date(Date.now() - windowMinutes * 60_000);
  const [{ n }] = await db.select({ n: sql<number>`count(*)` }).from(rateEvents).where(and(eq(rateEvents.key, k), gte(rateEvents.createdAt, since)));
  if (Number(n) >= max) return false;
  if (record) await db.insert(rateEvents).values({ key: k });
  // Now and then, clear out anything older than a day.
  if (Math.random() < 0.02) await db.delete(rateEvents).where(lt(rateEvents.createdAt, new Date(Date.now() - 864e5))).catch(() => {});
  return true;
}

/** Record an event without checking (e.g. a failed sign-in). */
export async function record(key: string) {
  await db.insert(rateEvents).values({ key: hashKey(key) });
}

/** Forget a key's events (e.g. after a successful sign-in). */
export async function clear(key: string) {
  await db.delete(rateEvents).where(eq(rateEvents.key, hashKey(key)));
}

/** How many events a key has had in the window (nothing is recorded). */
export async function count(key: string, windowMinutes: number) {
  const since = new Date(Date.now() - windowMinutes * 60_000);
  const [{ n }] = await db.select({ n: sql<number>`count(*)` }).from(rateEvents).where(and(eq(rateEvents.key, hashKey(key)), gte(rateEvents.createdAt, since)));
  return Number(n);
}
