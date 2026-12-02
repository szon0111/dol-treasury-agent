import { and, eq, isNotNull } from "drizzle-orm";
import type { Hex } from "viem";
import { GovernanceIndex } from "../chain/governance";
import { revertName, type Treasury } from "../chain/treasury";
import type { Db } from "../db/client";
import { invoices } from "../db/schema";
import { syncOne } from "./sync";

/**
 * SPEC.md:144: calls close on proposals past their deadline, through the relayer wallet.
 * v0.3: also closes expired governance votes (milestones, wind-downs), read from the chain;
 * the contract lets anyone close them. Pass one GovernanceIndex per process to skip
 * records already closed.
 */
export async function closeExpired(db: Db, chain: Treasury, gov: GovernanceIndex = new GovernanceIndex(chain)): Promise<Hex[]> {
  const rows = await db
    .select({ id: invoices.id, deadline: invoices.deadline })
    .from(invoices)
    .where(and(eq(invoices.contractState, "voting"), isNotNull(invoices.deadline)));
  const now = await chain.blockTime();
  const closed: Hex[] = [];
  const tryClose = async (id: Hex) => {
    try {
      closed.push(await chain.close(id));
    } catch (e) {
      if (revertName(e) !== "WrongState") throw e;
    }
  };
  for (const r of rows) {
    if (BigInt(Math.floor(r.deadline!.getTime() / 1000)) >= now) continue;
    await tryClose(r.id as Hex);
    await syncOne(db, chain, r.id as Hex);
  }
  for (const g of await gov.open()) {
    if (g.p.deadline < now) await tryClose(g.id);
  }
  return closed;
}
