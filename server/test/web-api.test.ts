import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import type { Hex } from "viem";
import type { Treasury } from "../src/chain/treasury";
import { closeDb, openDb, type Db } from "../src/db/client";
import { createApp } from "../src/http/app";
import { canMintFor } from "../src/http/backer";
import { startAnvil, treasuryFor, USD, type Fixture } from "./helpers/anvil";
import { testConfig, VENDOR_KEY } from "./helpers/config";

let fx: Fixture;
let chain: Treasury;
let db: Db;
let app: Hono;
let webDist: string;

beforeAll(async () => {
  fx = await startAnvil();
  chain = treasuryFor(fx);
  webDist = mkdtempSync(join(tmpdir(), "dol-web-"));
  mkdirSync(join(webDist, "assets"));
  writeFileSync(join(webDist, "index.html"), "<!doctype html><title>Dol treasury</title>");
  writeFileSync(join(webDist, "assets", "app.js"), "console.log('dol')");
});
afterAll(() => fx.stop());
beforeEach(async () => {
  db = await openDb("pglite:memory");
  app = createApp({ cfg: testConfig(fx), db, chain, decimals: 6, webDist });
});
afterEach(() => closeDb(db));

describe("endpoints for the pages", () => {
  test("GET /treasury names the founder and says whether the token can be minted", async () => {
    const t = await (await app.request("/treasury")).json();
    expect(t.founder.toLowerCase()).toBe(fx.addr.founder.toLowerCase());
    expect(t.canMint).toBe(true);
  });

  test("GET /backers/:address shows a backer's deposit, balance and allowance", async () => {
    const b = await (await app.request(`/backers/${fx.addr.b30}`)).json();
    expect(b.contribution.usd).toBe("30");
    expect(b.tokenBalance.usd).toBe("0");
    expect(BigInt(b.allowance)).toBeGreaterThan(0n);
    expect(b.isFounder).toBe(false);
    const f = await (await app.request(`/backers/${fx.addr.founder}`)).json();
    expect(f.isFounder).toBe(true);
    expect(f.contribution.raw).toBe("0");
    expect((await app.request("/backers/0x123")).status).toBe(400);
  });

  test("GET /proposals?voter= says whether that wallet voted", async () => {
    const res = await app.request("/invoices", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${VENDOR_KEY}` },
      body: JSON.stringify({ payee: fx.addr.vendor, amount: "50", purpose: "audit" }),
    });
    const { invoiceId } = (await res.json()) as { invoiceId: Hex };
    await fx.write("b50", fx.treasury, fx.treasuryAbi, "vote", [invoiceId, true]);
    const find = (list: { invoiceId: string; voted: boolean | null }[]) => list.find((p) => p.invoiceId === invoiceId)!;
    expect(find(await (await app.request(`/proposals?voter=${fx.addr.b50}`)).json()).voted).toBe(true);
    expect(find(await (await app.request(`/proposals?voter=${fx.addr.b20}`)).json()).voted).toBe(false);
    expect(find(await (await app.request("/proposals")).json()).voted).toBeNull();
    expect((await chain.getPayment(invoiceId)).yes).toBe(50n * USD);
  });
});

describe("serving web/dist", () => {
  test("pages return index.html; assets are files; API routes are unchanged", async () => {
    for (const path of ["/", "/vote"]) {
      const res = await app.request(path);
      expect(res.headers.get("content-type")).toMatch(/text\/html/);
      expect(await res.text()).toMatch(/Dol treasury/);
    }
    expect(await (await app.request("/assets/app.js")).text()).toMatch(/dol/);
    expect((await app.request("/assets/missing.js")).status).toBe(404);
    expect((await app.request("/treasury")).headers.get("content-type")).toMatch(/json/);
    expect((await app.request("/healthz")).status).toBe(200);
    // A mistyped API GET answers 404, not the page (vendor agents expect JSON).
    for (const path of ["/api/nope", "/proposals/x/y", "/backers"]) expect((await app.request(path)).status).toBe(404);
  });

  test("without webDist, unknown paths stay 404", async () => {
    const plain = createApp({ cfg: testConfig(fx), db, chain, decimals: 6 });
    expect((await plain.request("/vote")).status).toBe(404);
  });
});

test("live HSP never offers the test-token mint (HSP's USDC has no open mint)", () => {
  expect(canMintFor("standin", 133)).toBe(true);
  expect(canMintFor("standin", 31337)).toBe(true);
  expect(canMintFor("live", 133)).toBe(false);
  expect(canMintFor("standin", 177)).toBe(false);
});
