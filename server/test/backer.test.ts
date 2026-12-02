import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Hono } from "hono";
import type { Hex } from "viem";
import { VOTE_TYPES, type Treasury } from "../src/chain/treasury";
import { closeDb, openDb, type Db } from "../src/db/client";
import { createApp } from "../src/http/app";
import { closeExpired } from "../src/jobs/closer";
import { startAnvil, treasuryFor, type Fixture, type Role } from "./helpers/anvil";
import { testConfig, VENDOR_KEY } from "./helpers/config";

let fx: Fixture;
let chain: Treasury;
let db: Db;
let app: Hono;

beforeAll(async () => {
  fx = await startAnvil();
  chain = treasuryFor(fx);
});
afterAll(() => fx.stop());
beforeEach(async () => {
  db = await openDb("pglite:memory");
  app = createApp({ cfg: testConfig(fx), db, chain, decimals: 6, fetchIp: async () => "209.71.120.227" });
});
afterEach(() => closeDb(db));

async function invoice(amount: string): Promise<Hex> {
  const res = await app.request("/invoices", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${VENDOR_KEY}` },
    body: JSON.stringify({ payee: fx.addr.vendor, amount, purpose: `proposal ${amount}` }),
  });
  return (await res.json()).invoiceId;
}

async function sign(who: Role, id: Hex, support: boolean, terms?: { amount: bigint }) {
  const p = await chain.getPayment(id);
  return fx.accounts[who].signTypedData({
    domain: chain.domain(),
    types: VOTE_TYPES,
    primaryType: "Vote",
    message: { invoiceId: id, payee: p.payee, amount: terms?.amount ?? p.amount, purposeHash: p.purposeHash, support },
  });
}

const vote = (id: Hex, support: boolean, signature: string) =>
  app.request(`/proposals/${id}/vote`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ support, signature }) });

describe("backer endpoints", () => {
  test("GET /treasury shows the budget, balances and the stand-in banner", async () => {
    const t = await (await app.request("/treasury")).json();
    expect(t.phase).toBe("Operating");
    expect(t.banner).toBe("HSP stand-in: no real payment");
    expect(t.totalContributed.usd).toBe("100");
    expect(t.treasuryBalance.raw).toBe((await chain.tokenBalance(fx.treasury)).toString());
    expect(t.agentWalletBalance.usd).toBe("0");
    expect(Array.isArray(t.payments)).toBe(true);
  });

  test("GET /proposals lists open votes with the data to sign", async () => {
    const id = await invoice("50");
    const list = await (await app.request("/proposals")).json();
    const p = list.find((x: { invoiceId: string }) => x.invoiceId === id);
    expect(p.typedData.primaryType).toBe("Vote");
    expect(p.typedData.message.amount).toBe("50000000");
    expect(p.purpose).toBe("proposal 50");
  });

  test("two signed votes pass the proposal through the relayer", async () => {
    const id = await invoice("50");
    expect((await vote(id, true, await sign("b50", id, true))).status).toBe(200);
    const res = await vote(id, true, await sign("b20", id, true));
    const body = await res.json();
    expect(body.state).toBe("Approved");
    expect(body.signer.toLowerCase()).toBe(fx.addr.b20.toLowerCase());
  });

  test("non-backer vote is refused without a transaction", async () => {
    const id = await invoice("50");
    const nonce = await fx.client.getTransactionCount({ address: fx.addr.relayer });
    const res = await vote(id, true, await sign("vendor", id, true));
    expect(res.status).toBe(403);
    expect(await fx.client.getTransactionCount({ address: fx.addr.relayer })).toBe(nonce);
  });

  test("a signature for other terms is refused", async () => {
    const id = await invoice("50");
    const res = await vote(id, true, await sign("b50", id, true, { amount: 5_000_000n }));
    expect(res.status).toBe(403);
  });

  test("a second vote, a malformed signature and a closed vote are refused", async () => {
    const id = await invoice("50");
    await vote(id, false, await sign("b30", id, false));
    expect((await vote(id, false, await sign("b30", id, false))).status).toBe(409);
    expect((await vote(id, true, "0x1234")).status).toBe(400);
    await fx.warp(181);
    expect((await vote(id, true, await sign("b50", id, true))).status).toBe(409);
  });

  test("the closer rejects a vote past its deadline", async () => {
    const id = await invoice("30");
    await fx.warp(181);
    const closed = await closeExpired(db, chain);
    expect(closed.length).toBeGreaterThanOrEqual(1);
    expect((await chain.getPayment(id)).state).toBe("Rejected");
    const got = await (await app.request(`/invoices/${id}`)).json();
    expect(got.status).toBe("rejected");
  });

  test("GET /api/ip shows the outbound IP, or 502", async () => {
    expect(await (await app.request("/api/ip")).json()).toEqual({ ip: "209.71.120.227" });
    const failing = createApp({ cfg: testConfig(fx), db, chain, decimals: 6, fetchIp: async () => { throw new Error("down"); } });
    expect((await failing.request("/api/ip")).status).toBe(502);
  });
});
