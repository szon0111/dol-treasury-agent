// v0.3: the payer and the jobs after a wind-down, and with governance records.
import { afterEach, describe, expect, test } from "bun:test";
import type { Hex } from "viem";
import { closeExpired } from "../src/jobs/closer";
import { syncOne } from "../src/jobs/sync";
import { newInvoiceId } from "../src/money";
import { founderRetry } from "../src/payer/payer";
import { USD } from "./helpers/anvil";
import { makeWorld, type World } from "./helpers/world";
import { withOverrides } from "./helpers/wrap";

let w: World;
afterEach(() => w?.stop());

async function windDown(w: World): Promise<Hex> {
  const { fx } = w;
  await fx.write("b20", fx.treasury, fx.treasuryAbi, "proposeWindDown", []);
  const id = await w.chain.windDownId();
  await fx.write("b50", fx.treasury, fx.treasuryAbi, "vote", [id, true]);
  await fx.write("b20", fx.treasury, fx.treasuryAbi, "vote", [id, true]);
  expect(await w.chain.phase()).toBe("WoundDown");
  return id;
}

describe("payer after wind-down", () => {
  test("an approved invoice gets no new order", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    await windDown(w);
    await w.payer().tick();
    expect(w.hsp.calls).toEqual([]);
    const row = await w.row(id);
    expect(row.payerStep).toBe("stuck");
    expect(row.statusReason).toContain("WoundDown");
    expect((await w.chain.getPayment(id)).state).toBe("Approved");
    // A second tick leaves it alone.
    await w.payer().tick();
    expect(w.hsp.calls).toEqual([]);
    await expect(founderRetry(w.db, w.chain, id)).rejects.toThrow(/WoundDown/);
  });

  test("an open release made before the wind-down is returned, and no new order follows", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    // Released, then the process died before signing.
    await w.chain.release(id, 5n * USD);
    await syncOne(w.db, w.chain, id);
    await windDown(w);
    await w.payer().tick();
    expect((await w.chain.getPayment(id)).state).toBe("Approved");
    expect(await w.chain.tokenBalance(w.fx.addr.agent)).toBe(0n);
    expect(await w.chain.openRelease()).toBe(`0x${"0".repeat(64)}`);
    await w.payer().tick();
    expect(w.hsp.calls).toEqual([]);
    expect((await w.row(id)).payerStep).toBe("stuck");
    // Each backer can now take the whole balance back.
    expect(await w.chain.exitable(w.fx.addr.b50)).toBe(50n * USD);
  });

  test("a payment submitted before the wind-down still settles", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    let pending = true;
    const slow = withOverrides(w.hsp, {
      queryPayment: async (i) => (pending ? { status: "payment-submitted" } : w.hsp.queryPayment(i)),
    });
    await w.payer("p1", { hsp: slow }).tick();
    expect((await w.row(id)).payerStep).toBe("submitted");
    await windDown(w);
    pending = false;
    const payer = w.payer("p1", { hsp: slow });
    await payer.tick();
    expect((await w.chain.getPayment(id)).state).toBe("Paid");
    expect((await w.row(id)).payerStep).toBe("settled");
  });
});

describe("closer and governance records", () => {
  test("closeExpired closes an expired milestone vote and an expired wind-down vote", async () => {
    w = await makeWorld();
    const { fx } = w;
    const ms = newInvoiceId();
    await fx.write("founder", fx.treasury, fx.treasuryAbi, "proposeMilestone", [ms, 10n * USD, "New logo"]);
    await fx.write("b30", fx.treasury, fx.treasuryAbi, "proposeWindDown", []);
    const wd = await w.chain.windDownId();
    expect(await closeExpired(w.db, w.chain)).toEqual([]);
    await fx.warp(181);
    const closed = await closeExpired(w.db, w.chain);
    expect(closed).toHaveLength(2);
    expect((await w.chain.getPayment(ms)).state).toBe("Rejected");
    expect((await w.chain.getPayment(wd)).state).toBe("Rejected");
    // Nothing left to close; a second run sends nothing.
    expect(await closeExpired(w.db, w.chain)).toEqual([]);
  });
});
