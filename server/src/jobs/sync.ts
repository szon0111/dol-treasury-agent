import { eq, inArray } from "drizzle-orm";
import type { Hex } from "viem";
import type { Payment, PaymentState, Treasury } from "../chain/treasury";
import type { Db } from "../db/client";
import { invoices, type ContractState } from "../db/schema";

export const CONTRACT_STATE: Record<PaymentState, ContractState | null> = {
  None: null,
  Voting: "voting",
  Approved: "approved",
  Rejected: "rejected",
  Released: "released",
  Paid: "paid",
};

/** The chain decides (gap B11); the row follows. `None` leaves a pending row pending. */
export async function syncOne(db: Db, chain: Treasury, id: Hex): Promise<Payment> {
  const p = await chain.getPayment(id);
  const state = CONTRACT_STATE[p.state];
  if (state) {
    await db
      .update(invoices)
      .set({ contractState: state, deadline: p.deadline > 0n ? new Date(Number(p.deadline) * 1000) : null })
      .where(eq(invoices.id, id));
  }
  return p;
}

export async function syncStates(db: Db, chain: Treasury): Promise<void> {
  const rows = await db
    .select({ id: invoices.id })
    .from(invoices)
    .where(inArray(invoices.contractState, ["pending", "voting", "approved", "released"]));
  for (const r of rows) await syncOne(db, chain, r.id as Hex);
}
