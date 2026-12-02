import type { Proposal } from "./api";

/** Gap B1: the stored terms from the server plus the backer's choice. */
export function voteTypedData(p: Proposal, support: boolean) {
  const t = p.typedData;
  return {
    domain: t.domain,
    types: { Vote: t.types.Vote.map((f) => ({ name: f.name, type: f.type })) },
    primaryType: "Vote" as const,
    message: { ...t.message, amount: BigInt(t.message.amount), support },
  };
}
