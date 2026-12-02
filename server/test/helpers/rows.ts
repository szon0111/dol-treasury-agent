import type { Hex } from "viem";
import type { Db } from "../../src/db/client";
import { invoices } from "../../src/db/schema";
import { newInvoiceId, purposeHash } from "../../src/money";

export async function insertInvoice(db: Db, over: Partial<typeof invoices.$inferInsert> = {}): Promise<Hex> {
  const id = (over.id as Hex | undefined) ?? newInvoiceId();
  await db.insert(invoices).values({
    id,
    vendorKeyId: "test",
    payee: "0x000000000000000000000000000000000000dEaD",
    amountUsd: "5",
    amountRaw: "5000000",
    purpose: "test",
    purposeHash: purposeHash("test"),
    contractState: "pending",
    ...over,
  });
  return id;
}
