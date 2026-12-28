import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { closeDb } from "./helpers";

after(closeDb);

type Entry = { idx: number; when: number; tag: string };
const { entries } = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as { entries: Entry[] };

test("every migration ran on the empty database", async () => {
  const [{ n }] = await db.execute<{ n: number }>(sql`select count(*)::int as n from drizzle.__drizzle_migrations`);
  assert.equal(n, entries.length);
});

// The migrator skips anything dated before the last migration a database already has.
test("each migration is dated after the one before it", () => {
  for (const [i, e] of entries.entries()) if (i) assert.ok(e.when > entries[i - 1].when, `${e.tag} must have a later "when" than ${entries[i - 1].tag}, or live databases will skip it`);
});
