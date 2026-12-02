// v0.3 API contract: docs/history/specs/2026-12-03-v0.3-api.md
import { afterEach, describe, expect, test } from "bun:test";
import type { Hono } from "hono";
import { hashTypedData, keccak256, toHex, zeroAddress, type Hex } from "viem";
import { DELEGATE_VOTE_TYPES } from "../src/chain/treasury";
import { closeDb, openDb, type Db } from "../src/db/client";
import { createApp } from "../src/http/app";
import { WIND_DOWN_PURPOSE } from "../src/http/backer";
import { newInvoiceId } from "../src/money";
import { startAnvil, treasuryFor, USD, type Fixture } from "./helpers/anvil";
import { testConfig, VENDOR_KEY } from "./helpers/config";

let fx: Fixture | undefined;
let db: Db | undefined;
afterEach(async () => {
  if (db) await closeDb(db);
  db = undefined;
  fx?.stop();
  fx = undefined;
});

async function world() {
  fx = await startAnvil();
  db = await openDb("pglite:memory");
  const chain = treasuryFor(fx);
  const app: Hono = createApp({ cfg: testConfig(fx), db, chain, decimals: 6 });
  const get = async (path: string) => (await app.request(path)).json();
  return { f: fx, chain, app, get };
}

async function payReturns(f: Fixture, usd: bigint) {
  await f.write("founder", f.token, f.mockUsdAbi, "mint", [f.addr.founder, usd * USD]);
  await f.write("founder", f.token, f.mockUsdAbi, "approve", [f.treasury, usd * USD]);
  await f.write("founder", f.treasury, f.treasuryAbi, "payReturns", [usd * USD]);
}

describe("GET /treasury (v0.3 fields)", () => {
  test("spendable, returnsHeld, milestoneBudget and no wind-down", async () => {
    const { f, get } = await world();
    await payReturns(f, 10n);
    const t = await get("/treasury");
    expect(t.phase).toBe("Operating");
    expect(t.spendable).toEqual({ raw: String(100n * USD), usd: "100" });
    expect(t.returnsHeld).toEqual({ raw: String(10n * USD), usd: "10" });
    expect(t.milestoneBudget).toEqual({ raw: "0", usd: "0" });
    expect(t.windDown).toBeNull();
    // v0.2 field unchanged: the raw token balance.
    expect(t.treasuryBalance.usd).toBe("110");
  });

  test("windDown names the latest record and its state; phase WoundDown after it passes", async () => {
    const { f, chain, get } = await world();
    await f.write("b20", f.treasury, f.treasuryAbi, "proposeWindDown", []);
    const id = await chain.windDownId();
    expect((await get("/treasury")).windDown).toEqual({ id, state: "Voting" });
    await f.write("b50", f.treasury, f.treasuryAbi, "vote", [id, true]);
    await f.write("b20", f.treasury, f.treasuryAbi, "vote", [id, true]);
    const t = await get("/treasury");
    expect(t.windDown).toEqual({ id, state: "Approved" });
    expect(t.phase).toBe("WoundDown");
  });
});

describe("GET /backers/:address (v0.3 fields)", () => {
  test("delegate, claimableReturns, exitable and exited", async () => {
    const { f, get } = await world();
    let b = await get(`/backers/${f.addr.b50}`);
    expect(b.delegate).toBeNull();
    expect(b.claimableReturns).toEqual({ raw: "0", usd: "0" });
    expect(b.exitable).toEqual({ raw: "0", usd: "0" });
    expect(b.exited).toEqual({ raw: "0", usd: "0" });
    await f.write("b50", f.treasury, f.treasuryAbi, "setDelegate", [f.addr.vendor]);
    await payReturns(f, 10n);
    b = await get(`/backers/${f.addr.b50}`);
    expect(b.delegate).toBe(f.addr.vendor);
    expect(b.claimableReturns.usd).toBe("5");
    await f.write("b50", f.treasury, f.treasuryAbi, "setDelegate", [zeroAddress]);
    expect((await get(`/backers/${f.addr.b50}`)).delegate).toBeNull();
  });

  test("after wind-down: exitable, then exited", async () => {
    const { f, chain, get } = await world();
    await f.write("b20", f.treasury, f.treasuryAbi, "proposeWindDown", []);
    const id = await chain.windDownId();
    await f.write("b50", f.treasury, f.treasuryAbi, "vote", [id, true]);
    await f.write("b30", f.treasury, f.treasuryAbi, "vote", [id, true]);
    expect((await get(`/backers/${f.addr.b30}`)).exitable.usd).toBe("30");
    await f.write("b30", f.treasury, f.treasuryAbi, "exit", []);
    const b = await get(`/backers/${f.addr.b30}`);
    expect(b.exitable.usd).toBe("0");
    expect(b.exited.usd).toBe("30");
  });
});

describe("GET /proposals (v0.3)", () => {
  async function seeded() {
    const w = await world();
    const { f, app } = w;
    const res = await app.request("/invoices", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${VENDOR_KEY}` },
      body: JSON.stringify({ payee: f.addr.vendor, amount: "50", purpose: "audit" }),
    });
    const { invoiceId } = (await res.json()) as { invoiceId: Hex };
    await f.warp(5);
    const milestoneId = newInvoiceId();
    await f.write("founder", f.treasury, f.treasuryAbi, "proposeMilestone", [milestoneId, 40n * USD, "Ship the mobile app"]);
    await f.warp(5);
    await f.write("b20", f.treasury, f.treasuryAbi, "proposeWindDown", []);
    const windDownId = await w.chain.windDownId();
    return { ...w, invoiceId, milestoneId, windDownId };
  }

  test("lists invoices and governance records newest first, each with its kind", async () => {
    const { f, get, invoiceId, milestoneId, windDownId } = await seeded();
    const list = (await get("/proposals")) as any[];
    expect(list.map((p) => p.invoiceId)).toEqual([windDownId, milestoneId, invoiceId]);
    expect(list.map((p) => p.kind)).toEqual(["windDown", "milestone", "payment"]);

    const [wd, ms, inv] = list;
    expect(inv.purpose).toBe("audit");
    expect(inv.payee).toBe(f.addr.vendor);
    expect(keccak256(toHex(inv.purpose))).toBe(inv.purposeHash);

    expect(ms.payee).toBe(zeroAddress);
    expect(ms.amount).toEqual({ raw: String(40n * USD), usd: "40" });
    expect(ms.purpose).toBe("Ship the mobile app");
    expect(keccak256(toHex(ms.purpose))).toBe(ms.purposeHash);
    expect(ms.typedData.message.purposeHash).toBe(ms.purposeHash);

    expect(wd.payee).toBe(zeroAddress);
    expect(wd.amount).toEqual({ raw: "0", usd: "0" });
    expect(wd.purpose).toBe(WIND_DOWN_PURPOSE);
    expect(wd.purpose).toBe("Wind down the treasury: stop all payments and return the money to the backers.");
    expect(wd.purposeHash).toBe(keccak256(toHex("WIND_DOWN")));
    expect(wd.typedData.message.purposeHash).toBe(wd.purposeHash);
    for (const p of list) {
      expect(p.totalContributed.usd).toBe("100");
      expect(p.notes).toEqual([]);
      expect(p.voted).toBeNull();
    }
  });

  test("delegateTypedData is a DelegateVote template that the contract accepts", async () => {
    const { f, chain, get, milestoneId } = await seeded();
    const ms = ((await get("/proposals")) as any[]).find((p) => p.invoiceId === milestoneId);
    expect(ms.delegateTypedData.primaryType).toBe("DelegateVote");
    expect(ms.delegateTypedData.domain).toEqual(ms.typedData.domain);
    expect(ms.delegateTypedData.types).toEqual(DELEGATE_VOTE_TYPES);
    expect(ms.delegateTypedData.message).toEqual({ invoiceId: milestoneId, payee: zeroAddress, amount: String(40n * USD), purposeHash: ms.purposeHash });
    const m = ms.delegateTypedData.message;
    const local = hashTypedData({
      ...ms.delegateTypedData,
      message: { ...m, amount: BigInt(m.amount), support: true, backer: f.addr.b30 },
    });
    expect(local).toBe(await chain.delegateVoteDigest(milestoneId, f.addr.b30, true));
  });

  test("?backer= and ?voter= say whether that backer's weight voted", async () => {
    const { f, get, milestoneId, invoiceId } = await seeded();
    await f.write("b30", f.treasury, f.treasuryAbi, "setDelegate", [f.addr.vendor]);
    await f.write("vendor", f.treasury, f.treasuryAbi, "voteFor", [milestoneId, f.addr.b30, true]);
    const voted = async (q: string, id: Hex) => ((await get(`/proposals?${q}`)) as any[]).find((p) => p.invoiceId === id).voted;
    expect(await voted(`backer=${f.addr.b30}`, milestoneId)).toBe(true);
    expect(await voted(`backer=${f.addr.b30}`, invoiceId)).toBe(false);
    expect(await voted(`voter=${f.addr.b30}`, milestoneId)).toBe(true);
    expect(await voted(`backer=${f.addr.b50}`, milestoneId)).toBe(false);
  });

  test("closed governance records leave the list", async () => {
    const { f, get, milestoneId } = await seeded();
    await f.write("b50", f.treasury, f.treasuryAbi, "vote", [milestoneId, false]);
    const ids = ((await get("/proposals")) as any[]).map((p) => p.invoiceId);
    expect(ids).not.toContain(milestoneId);
    expect(ids).toHaveLength(2);
  });
});
