import { and, eq, isNotNull, isNull, or } from "drizzle-orm";
import type { Db } from "./client";
import { invoices } from "./schema";

/** Gap C4: a lock never expires by time. Re-entrant for its owner. */
export async function takeLock(db: Db, id: string, owner: string): Promise<boolean> {
  const rows = await db
    .update(invoices)
    .set({ lockedBy: owner, lockedAt: new Date() })
    .where(and(eq(invoices.id, id), or(isNull(invoices.lockedBy), eq(invoices.lockedBy, owner))))
    .returning({ id: invoices.id });
  return rows.length === 1;
}

export async function releaseLock(db: Db, id: string, owner: string): Promise<void> {
  await db
    .update(invoices)
    .set({ lockedBy: null, lockedAt: null })
    .where(and(eq(invoices.id, id), eq(invoices.lockedBy, owner)));
}

/** Only a new process, at its start on the single machine, takes over locks. */
export async function adoptLocks(db: Db, owner: string): Promise<number> {
  const rows = await db
    .update(invoices)
    .set({ lockedBy: owner, lockedAt: new Date() })
    .where(isNotNull(invoices.lockedBy))
    .returning({ id: invoices.id });
  return rows.length;
}
