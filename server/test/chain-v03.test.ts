import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { hashTypedData, keccak256, toHex, zeroAddress, type Hex } from "viem";
import { DELEGATE_VOTE_TYPES, WIND_DOWN_HASH, type Treasury } from "../src/chain/treasury";
import { newInvoiceId } from "../src/money";
import { startAnvil, treasuryFor, USD, type Fixture } from "./helpers/anvil";

let fx: Fixture;
let chain: Treasury;
beforeAll(async () => {
  fx = await startAnvil();
  chain = treasuryFor(fx);
});
afterAll(() => fx.stop());

describe("Treasury v0.3 surface", () => {
  test("fresh reads: no delegate, no governance, no returns, no wind-down", async () => {
    expect(await chain.delegateOf(fx.addr.b50)).toBe(zeroAddress);
    expect(await chain.governanceCount()).toBe(0n);
    expect(await chain.windDownId()).toBe(`0x${"0".repeat(64)}`);
    expect(await chain.returnsHeld()).toBe(0n);
    expect(await chain.milestoneBudget()).toBe(0n);
    expect(await chain.spendable()).toBe(100n * USD);
    expect(await chain.claimableReturns(fx.addr.b50)).toBe(0n);
    expect(await chain.exitable(fx.addr.b50)).toBe(0n);
    expect(await chain.exited(fx.addr.b50)).toBe(0n);
  });

  test("a milestone is a governance record with its text and kind", async () => {
    const id = newInvoiceId();
    await fx.write("founder", fx.treasury, fx.treasuryAbi, "proposeMilestone", [id, 40n * USD, "Ship the mobile app"]);
    expect(await chain.governanceCount()).toBe(1n);
    expect(await chain.governanceIds(0n)).toBe(id);
    expect(await chain.kindOf(id)).toBe("milestone");
    expect(await chain.milestoneText(id)).toBe("Ship the mobile app");
    expect((await chain.getPayment(id)).purposeHash).toBe(keccak256(toHex("Ship the mobile app")));
    expect(await chain.kindOf(newInvoiceId())).toBe("payment");
  });

  test("voteBySigFor relays a delegate's vote with the backer's weight", async () => {
    const id = (await chain.governanceIds(0n)) as Hex;
    await fx.write("b30", fx.treasury, fx.treasuryAbi, "setDelegate", [fx.addr.vendor]);
    expect(await chain.delegateOf(fx.addr.b30)).toBe(fx.addr.vendor);
    const p = await chain.getPayment(id);
    const message = { invoiceId: id, payee: p.payee, amount: p.amount, purposeHash: p.purposeHash, support: true, backer: fx.addr.b30 };
    const local = hashTypedData({ domain: chain.domain(), types: DELEGATE_VOTE_TYPES, primaryType: "DelegateVote", message });
    expect(local).toBe(await chain.delegateVoteDigest(id, fx.addr.b30, true));
    const signature = await fx.accounts.vendor.signTypedData({ domain: chain.domain(), types: DELEGATE_VOTE_TYPES, primaryType: "DelegateVote", message });
    await chain.voteBySigFor(id, fx.addr.b30, true, signature);
    expect((await chain.getPayment(id)).yes).toBe(30n * USD);
    expect(await chain.hasVoted(id, fx.addr.b30)).toBe(true);
  });

  test("a wind-down record has kind windDown and the WIND_DOWN hash", async () => {
    await fx.write("b20", fx.treasury, fx.treasuryAbi, "proposeWindDown", []);
    const id = await chain.windDownId();
    expect(await chain.kindOf(id)).toBe("windDown");
    expect((await chain.getPayment(id)).purposeHash).toBe(WIND_DOWN_HASH);
    expect(await chain.governanceCount()).toBe(2n);
  });

  test("returns are held apart from the spendable balance", async () => {
    await fx.write("founder", fx.token, fx.mockUsdAbi, "mint", [fx.addr.founder, 10n * USD]);
    await fx.write("founder", fx.token, fx.mockUsdAbi, "approve", [fx.treasury, 10n * USD]);
    await fx.write("founder", fx.treasury, fx.treasuryAbi, "payReturns", [10n * USD]);
    expect(await chain.returnsHeld()).toBe(10n * USD);
    expect(await chain.spendable()).toBe(100n * USD);
    expect(await chain.claimableReturns(fx.addr.b50)).toBe(5n * USD);
  });
});
