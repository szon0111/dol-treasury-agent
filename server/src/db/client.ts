import { PGlite } from "@electric-sql/pglite";
import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-http";
import { migrate as migrateNeon } from "drizzle-orm/neon-http/migrator";
import { drizzle as drizzlePglite, type PgliteDatabase } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import * as schema from "./schema";

/** One query-builder type for both drivers; the calls this server uses are the same. */
export type Db = PgliteDatabase<typeof schema>;

const migrationsFolder = new URL("../../drizzle", import.meta.url).pathname;

/** `pglite:memory` is an in-process database for tests. Anything else is a Neon URL. */
export async function openDb(url: string): Promise<Db> {
  if (url === "pglite:memory") {
    const db = drizzlePglite(new PGlite(), { schema });
    await migratePglite(db, { migrationsFolder });
    return db;
  }
  const db = drizzleNeon(neon(url), { schema });
  await migrateNeon(db, { migrationsFolder });
  return db as unknown as Db;
}

/** Frees a PGlite database. Without it, a full test run can run out of memory. Neon needs nothing. */
export async function closeDb(db: Db): Promise<void> {
  const c = (db as unknown as { $client?: { close?: () => Promise<void> } }).$client;
  if (typeof c?.close === "function") await c.close();
}
