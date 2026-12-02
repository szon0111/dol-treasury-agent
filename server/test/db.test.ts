import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { closeDb, openDb, type Db } from "../src/db/client";
import { adoptLocks, releaseLock, takeLock } from "../src/db/locks";
import { hspEvents, invoices } from "../src/db/schema";
import { insertInvoice } from "./helpers/rows";

let db: Db;
beforeEach(async () => {
  db = await openDb("pglite:memory");
});
afterEach(() => closeDb(db));

describe("schema", () => {
  test("migrations create both tables with defaults", async () => {
    const id = await insertInvoice(db);
    const [row] = await db.select().from(invoices).where(eq(invoices.id, id));
    expect(row!.renewals).toBe(0);
    expect(row!.createdAt).toBeInstanceOf(Date);
    await db.insert(hspEvents).values({ invoiceId: id, tool: "create_order", request: { a: 1 } });
    const [ev] = await db.select().from(hspEvents);
    expect(ev!.request).toEqual({ a: 1 });
  });
});

describe("locks", () => {
  test("one owner at a time, re-entrant for the owner", async () => {
    const id = await insertInvoice(db);
    expect(await takeLock(db, id, "A")).toBe(true);
    expect(await takeLock(db, id, "B")).toBe(false);
    expect(await takeLock(db, id, "A")).toBe(true);
  });

  test("only the owner releases", async () => {
    const id = await insertInvoice(db);
    await takeLock(db, id, "A");
    await releaseLock(db, id, "B");
    expect(await takeLock(db, id, "B")).toBe(false);
    await releaseLock(db, id, "A");
    expect(await takeLock(db, id, "B")).toBe(true);
  });

  test("a lock never expires by time; a new process adopts it", async () => {
    const id = await insertInvoice(db);
    await takeLock(db, id, "A");
    await db.update(invoices).set({ lockedAt: new Date(0) }).where(eq(invoices.id, id));
    expect(await takeLock(db, id, "B")).toBe(false);
    expect(await adoptLocks(db, "C")).toBe(1);
    expect(await takeLock(db, id, "C")).toBe(true);
  });
});
