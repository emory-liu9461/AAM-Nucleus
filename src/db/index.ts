import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as { client?: ReturnType<typeof postgres> };

// Encrypted connections to any database that isn't on this machine (Neon requires TLS anyway).
const url = process.env.DATABASE_URL!;
const local = /@(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//.test(url ?? "");
const client = globalForDb.client ?? postgres(url, { max: 5, prepare: false, ssl: local ? false : "require" });
if (process.env.NODE_ENV !== "production") globalForDb.client = client;

export const db = drizzle(client, { schema });
export { schema };
