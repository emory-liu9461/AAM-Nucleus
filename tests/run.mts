/*
 * Runs the tests against a throwaway database.
 *   npm test
 *
 * Makes a new, empty database next to the one in DATABASE_URL, runs every migration on it, runs
 * tests/*.test.ts, and drops it again. Your own database is never read or written, and it only
 * runs on a local Postgres. The tests get none of your keys, and every outside service points at a
 * closed port, so nothing real can be sent.
 */
import "dotenv/config";
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const server = process.env.DATABASE_URL ?? "postgres://nucleus:nucleus@localhost:5432/nucleus";
if (!/@(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//.test(server)) {
  console.error("Tests only run on a Postgres on this computer. Point DATABASE_URL at a local one.");
  process.exit(1);
}

const name = `nucleus_test_${process.pid}_${Date.now()}`;
const url = new URL(server);
url.pathname = `/${name}`;
const admin = postgres(server, { max: 1 });
await admin.unsafe(`create database "${name}"`);

let code = 1;
try {
  const client = postgres(url.href, { max: 1, onnotice: () => {} });
  try {
    await migrate(drizzle(client), { migrationsFolder: path.join(root, "drizzle") });
  } finally {
    await client.end();
  }

  const nowhere = "http://127.0.0.1:9";
  const services = ["DEEPSEEK", "GEMINI", "GEOCODE", "META", "PLACES", "POSTMARK", "ROUTE", "STRIPE", "TWILIO", "WEATHER", "YOUTUBE"];
  const files = readdirSync(path.join(root, "tests")).filter((f) => f.endsWith(".test.ts")).map((f) => path.join("tests", f));
  const run = spawnSync(process.execPath, ["--import", "tsx", "--test", ...files], {
    cwd: root,
    stdio: "inherit",
    env: {
      NODE_ENV: "test",
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      FORCE_COLOR: process.env.FORCE_COLOR,
      DATABASE_URL: url.href,
      NUCLEUS_TEST_APIS: "1",
      ...Object.fromEntries(services.map((s) => [`${s}_API_BASE`, nowhere])),
    },
  });
  code = run.status ?? 1;
} finally {
  await admin.unsafe(`drop database if exists "${name}" with (force)`);
  await admin.end();
}
process.exit(code);
