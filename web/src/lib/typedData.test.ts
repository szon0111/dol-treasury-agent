import { hashTypedData } from "viem";
import { describe, expect, test } from "vitest";
import type { Proposal } from "./api";
import { voteTypedData } from "./typedData";

const proposal = {
  invoiceId: `0x${"ab".repeat(32)}`,
  typedData: {
    domain: { name: "DolTreasury", version: "1", chainId: 133, verifyingContract: "0x04bbA5D893383F899F29b946Db2A34c7Ea8D2e7f" },
    types: {
      Vote: [
        { name: "invoiceId", type: "bytes32" },
        { name: "payee", type: "address" },
        { name: "amount", type: "uint256" },
        { name: "purposeHash", type: "bytes32" },
        { name: "support", type: "bool" },
      ],
    },
    primaryType: "Vote",
    message: {
      invoiceId: `0x${"ab".repeat(32)}`,
      payee: "0x000000000000000000000000000000000000beef",
      amount: "50000000",
      purposeHash: `0x${"cd".repeat(32)}`,
    },
  },
} as unknown as Proposal;

describe("voteTypedData", () => {
  test("adds support and turns the amount into a bigint", () => {
    const t = voteTypedData(proposal, false);
    expect(t.message.amount).toBe(50_000_000n);
    expect(t.message.support).toBe(false);
    expect(t.primaryType).toBe("Vote");
  });

  test("hashes to the Vote struct of gap B1", () => {
    const expected = hashTypedData({
      domain: proposal.typedData.domain,
      types: { Vote: proposal.typedData.types.Vote.map((f) => ({ ...f })) },
      primaryType: "Vote",
      message: {
        invoiceId: proposal.typedData.message.invoiceId,
        payee: proposal.typedData.message.payee,
        amount: 50_000_000n,
        purposeHash: proposal.typedData.message.purposeHash,
        support: true,
      },
    });
    expect(hashTypedData(voteTypedData(proposal, true))).toBe(expected);
  });
});
