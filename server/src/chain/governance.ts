import type { Hex } from "viem";
import type { Payment, RecordKind, Treasury } from "./treasury";

/**
 * v0.3 governance records (milestones, wind-downs) live only on the chain, listed by
 * `governanceIds`. An ID never changes, and a record that left Voting never returns to it,
 * so both facts are remembered for the life of the process.
 */
export class GovernanceIndex {
  private readonly ids: Hex[] = [];
  private readonly done = new Set<string>();
  private readonly kinds = new Map<string, RecordKind>();
  constructor(private readonly chain: Treasury) {}

  /** Every governance record still in Voting, newest first, with its kind and on-chain terms. */
  async open(): Promise<{ id: Hex; kind: RecordKind; p: Payment }[]> {
    const n = Number(await this.chain.governanceCount());
    // Indexed writes, not push: two overlapping calls write the same value to the same slot.
    for (let i = this.ids.length; i < n; i++) this.ids[i] = await this.chain.governanceIds(BigInt(i));
    const out = [];
    for (const id of this.ids.slice(0, n).reverse()) {
      if (this.done.has(id)) continue;
      const p = await this.chain.getPayment(id);
      if (p.state !== "Voting") {
        this.done.add(id);
        continue;
      }
      let kind = this.kinds.get(id);
      if (!kind) this.kinds.set(id, (kind = await this.chain.kindOf(id)));
      out.push({ id, kind, p });
    }
    return out;
  }
}
