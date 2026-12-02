import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { erc20Abi, hashTypedData, maxUint256, zeroAddress } from "viem";
import { revertName, VOTE_TYPES, type Treasury } from "../src/chain/treasury";
import { newInvoiceId, purposeHash } from "../src/money";
import { startAnvil, treasuryFor, USD, type Fixture } from "./helpers/anvil";

let fx: Fixture;
let chain: Treasury;
beforeAll(async () => {
  fx = await startAnvil();
  chain = treasuryFor(fx);
});
afterAll(() => fx.stop());

describe("Treasury", () => {
  test("reads the funded demo treasury", async () => {
    expect(await chain.phase()).toBe("Operating");
    expect(await chain.totalContributed()).toBe(100n * USD);
    expect(await chain.budgetLeft()).toBe(20n * USD);
    expect(await chain.tokenDecimals()).toBe(6);
    expect((await chain.getPayment(newInvoiceId())).state).toBe("None");
  });

  test("requestPayment inside the budget is Approved", async () => {
    const id = newInvoiceId();
    await chain.requestPayment(id, fx.addr.vendor, 5n * USD, purposeHash("x"));
    expect((await chain.getPayment(id)).state).toBe("Approved");
    expect(await chain.budgetLeft()).toBe(15n * USD);
  });

  test("the agent queue sends concurrent transactions in order", async () => {
    const [a, b] = [newInvoiceId(), newInvoiceId()];
    await Promise.all([
      chain.requestPayment(a, fx.addr.vendor, 1n * USD, purposeHash("a")),
      chain.requestPayment(b, fx.addr.vendor, 1n * USD, purposeHash("b")),
    ]);
    expect((await chain.getPayment(a)).state).toBe("Approved");
    expect((await chain.getPayment(b)).state).toBe("Approved");
  });

  test("revertName names the custom error", async () => {
    const err = await chain.requestPayment(newInvoiceId(), zeroAddress, 1n, purposeHash("z")).catch((e) => e);
    expect(revertName(err)).toBe("ZeroPayee");
  });

  test("the vote digest matches viem's typed-data hash", async () => {
    const id = newInvoiceId();
    await chain.requestPayment(id, fx.addr.vendor, 50n * USD, purposeHash("big"));
    const p = await chain.getPayment(id);
    expect(p.state).toBe("Voting");
    const local = hashTypedData({
      domain: chain.domain(),
      types: VOTE_TYPES,
      primaryType: "Vote",
      message: { invoiceId: id, payee: p.payee, amount: p.amount, purposeHash: p.purposeHash, support: true },
    });
    expect(local).toBe(await chain.voteDigest(id, true));
  });

  test("setup gives the treasury a standing allowance from the agent", async () => {
    await fx.write("agent", fx.token, erc20Abi, "approve", [fx.treasury, 0n]);
    await chain.approveTreasuryFromAgent();
    const allowance = await fx.client.readContract({
      address: fx.token, abi: erc20Abi, functionName: "allowance", args: [fx.addr.agent, fx.treasury],
    });
    expect(allowance).toBe(maxUint256);
  });

  test("transferFromAgent moves the token", async () => {
    await fx.write("founder", fx.token, fx.mockUsdAbi, "mint", [fx.addr.agent, 1n * USD]);
    const before = await chain.tokenBalance(fx.addr.vendor);
    await chain.transferFromAgent(fx.addr.vendor, 1n * USD);
    expect(await chain.tokenBalance(fx.addr.vendor)).toBe(before + 1n * USD);
  });
});
