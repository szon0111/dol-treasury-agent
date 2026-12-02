import { afterEach, describe, expect, test } from "bun:test";
import { adoptLocks } from "../src/db/locks";
import { founderRetry } from "../src/payer/payer";
import { USD } from "./helpers/anvil";
import { crashOnce, withOverrides } from "./helpers/wrap";
import { makeWorld, type World } from "./helpers/world";

let w: World;
afterEach(() => w?.stop());
const count = (calls: string[], tool: string) => calls.filter((c) => c === tool).length;
const SIX_MINUTES = 6 * 60_000;

describe("crash resume", () => {
  test("crash before signing: the funds go back and the same order is paid once", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    const before = await w.chain.tokenBalance(w.fx.addr.vendor);
    const realRelease = w.chain.release.bind(w.chain);
    w.chain.release = async (...a) => {
      const hash = await realRelease(...a);
      w.chain.release = realRelease;
      throw new Error("process crashed"); // the release is mined; the process dies before signing
    };
    await w.payer("p1").tick();
    expect((await w.chain.getPayment(id)).state).toBe("Released");

    await adoptLocks(w.db, "p2");
    const p2 = w.payer("p2");
    await p2.tick(); // returns the funds; renewal 1
    expect((await w.row(id)).payerStep).toBe("ordered");
    await p2.tick(); // same order: prepare, release, sign, pay, record

    expect((await w.chain.getPayment(id)).state).toBe("Paid");
    expect(count(w.hsp.calls, "create_order")).toBe(1);
    expect(await w.chain.tokenBalance(w.fx.addr.vendor)).toBe(before + 5n * USD);
  });

  test("crash after submit: the same mandate is resubmitted and paid once", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    const before = await w.chain.tokenBalance(w.fx.addr.vendor);
    await w.payer("p1", { hsp: crashOnce(w.hsp, "submitPayment", "after") }).tick();
    expect((await w.row(id)).payerStep).toBe("signed");

    await adoptLocks(w.db, "p2");
    await w.payer("p2").tick();

    expect((await w.chain.getPayment(id)).state).toBe("Paid");
    expect(count(w.hsp.calls, "create_order")).toBe(1);
    expect(count(w.hsp.calls, "finalize_payment")).toBe(1);
    expect(count(w.hsp.calls, "submit_payment")).toBe(1); // HSP was asked first (gap C4)
    expect(await w.chain.tokenBalance(w.fx.addr.vendor)).toBe(before + 5n * USD);
  });

  test("crash after finalize: no second quote is signed; funds return after the deadline", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    await w.payer("p1", { hsp: crashOnce(w.hsp, "finalizePayment", "after") }).tick();
    expect((await w.row(id)).signedAt).not.toBeNull();

    await adoptLocks(w.db, "p2");
    const p2 = w.payer("p2");
    await p2.tick(); // the signature may still be usable: wait
    expect(count(w.hsp.calls, "prepare_payment")).toBe(1);
    expect((await w.chain.getPayment(id)).state).toBe("Released");

    w.clock.advance(SIX_MINUTES);
    await p2.tick(); // deadline passed and the agent still holds the money: return it
    expect((await w.row(id)).payerStep).toBe("returned");
    expect(count(w.hsp.calls, "prepare_payment")).toBe(1);
    expect(count(w.hsp.calls, "finalize_payment")).toBe(1);
  });
});

describe("expired quotes", () => {
  // Code 30043 at finalize: see hardening.test.ts (the payer waits for the signature deadline).

  test("after two renewals the payer stops and nothing is signed", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    const payer = w.payer("p1", { quoteMarginMs: SIX_MINUTES }); // every quote counts as expired
    await payer.tick();
    await payer.tick();
    await payer.tick();
    const row = await w.row(id);
    expect(row.payerStep).toBe("stuck");
    expect(row.renewals).toBe(3);
    expect(w.hsp.calls).not.toContain("finalize_payment");
    expect((await w.chain.getPayment(id)).state).toBe("Approved");
    expect(await w.chain.tokenBalance(w.fx.treasury)).toBe(100n * USD);
  });
});

describe("failed and slow payments", () => {
  test("payment-failed: funds return after the signature deadline; only the founder retries", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    w.hsp.faults.failNextPayment = true;
    const payer = w.payer();
    await payer.tick();
    expect((await w.row(id)).payerStep).toBe("submitted"); // deadline not passed yet
    w.clock.advance(SIX_MINUTES);
    await payer.tick();
    expect((await w.row(id)).payerStep).toBe("returned");
    expect((await w.chain.getPayment(id)).state).toBe("Approved");
    await payer.tick();
    expect(count(w.hsp.calls, "create_order")).toBe(1); // no new order by itself

    expect(await founderRetry(w.db, w.chain, id)).toMatch(/ready for one new order/);
    await payer.tick();
    expect((await w.chain.getPayment(id)).state).toBe("Paid");
    expect(count(w.hsp.calls, "create_order")).toBe(2);
  });

  test("payment-timeout: no return while the money has left the agent wallet", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    w.hsp.faults.timeoutPolls = 100;
    const payer = w.payer();
    await payer.tick();
    w.clock.advance(SIX_MINUTES);
    await payer.tick();
    const row = await w.row(id);
    expect(row.payerStep).toBe("submitted");
    expect(row.returnTxHash).toBeNull();
    w.hsp.faults.timeoutPolls = 0;
    await payer.tick();
    expect((await w.chain.getPayment(id)).state).toBe("Paid");
  });

  test("founder retry refuses an invoice that is not returned or stuck", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    await expect(founderRetry(w.db, w.chain, id)).rejects.toThrow(/not returned or stuck/);
  });
});

describe("settlement checks", () => {
  test("PayeeNotCredited: three retries, then stuck, and the release stays open", async () => {
    w = await makeWorld({ redirectPaymentsTo: "0x000000000000000000000000000000000000dEaD" });
    const id = await w.invoice("5");
    const payer = w.payer();
    for (let i = 0; i < 4; i++) await payer.tick();
    const row = await w.row(id);
    expect(row.settleAttempts).toBe(4);
    expect(row.payerStep).toBe("stuck");
    expect(row.statusReason).toMatch(/PayeeNotCredited/);
    expect((await w.chain.getPayment(id)).state).toBe("Released");
  });

  test("payment-safe without attribution is never recorded", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    const hsp = withOverrides(w.hsp, {
      queryPayment: async (i) => ({ ...(await w.hsp.queryPayment(i)), attributionVerified: false }),
    });
    await w.payer("p1", { hsp }).tick();
    const row = await w.row(id);
    expect(row.payerStep).toBe("stuck");
    expect(row.statusReason).toMatch(/attribution_verified/);
    expect((await w.chain.getPayment(id)).state).toBe("Released");
  });
});
