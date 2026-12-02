import { afterEach, describe, expect, test } from "bun:test";
import type { Hono } from "hono";
import { createApp } from "../src/http/app";
import { safeError } from "../src/errors";
import { testConfig, VENDOR_KEY } from "./helpers/config";
import { withOverrides } from "./helpers/wrap";
import { makeWorld, type World } from "./helpers/world";
import { USD } from "./helpers/anvil";

// Security review after Task 8: error text, typed-data checks, signatures handed to HSP.
let w: World;
afterEach(() => w?.stop());
const LEAK = "HTTP request failed. URL: https://rpc.example/v1/secret-key-123 Details: timeout";

describe("error text never leaks an RPC URL", () => {
  test("safeError removes URLs and keeps revert names", () => {
    expect(safeError(new Error(LEAK))).not.toMatch(/secret-key-123|https?:/);
    expect(safeError(new Error(LEAK))).toMatch(/timeout/);
  });

  test("an unclear requestPayment failure shows no URL in the public status", async () => {
    w = await makeWorld();
    const app: Hono = createApp({ cfg: testConfig(w.fx), db: w.db, chain: w.chain, decimals: 6 });
    w.chain.requestPayment = async () => {
      throw new Error(LEAK);
    };
    const res = await app.request("/invoices", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${VENDOR_KEY}` },
      body: JSON.stringify({ payee: w.fx.addr.vendor, amount: "1", purpose: "x" }),
    });
    const { invoiceId } = await res.json();
    const got = await (await app.request(`/invoices/${invoiceId}`)).text();
    expect(got).not.toMatch(/secret-key-123/);
  });

  test("a payer error shows no URL in the status reason", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    w.chain.releaseCap = async () => {
      throw new Error(LEAK);
    };
    await w.payer().tick();
    expect((await w.row(id)).statusReason).not.toMatch(/secret-key-123/);
  });
});

describe("the payer checks HSP's typed data before it releases or signs", () => {
  const tamper = (w: World, change: (m: Record<string, unknown>, d: Record<string, unknown>) => void) =>
    withOverrides(w.hsp, {
      preparePayment: async (i) => {
        const prep = await w.hsp.preparePayment(i);
        const message = { ...prep.eip712.message };
        const domain = { ...prep.eip712.domain };
        change(message, domain);
        return { ...prep, eip712: { ...prep.eip712, message, domain } };
      },
    });

  test.each([
    ["a larger value", (m: Record<string, unknown>) => void (m.value = 6n * USD)],
    ["another signer", (m: Record<string, unknown>) => void (m.from = "0x000000000000000000000000000000000000dEaD")],
    ["another chain", (_m: Record<string, unknown>, d: Record<string, unknown>) => void (d.chainId = 1)],
    ["another token", (_m: Record<string, unknown>, d: Record<string, unknown>) => void (d.verifyingContract = "0x000000000000000000000000000000000000dEaD")],
    ["a far deadline", (m: Record<string, unknown>) => void (m.validBefore = BigInt(Math.floor(Date.now() / 1000) + 86_400))],
  ])("%s is refused without a release", async (_name, change) => {
    w = await makeWorld();
    const id = await w.invoice("5");
    await w.payer("p1", { hsp: tamper(w, change) }).tick();
    const row = await w.row(id);
    expect(row.payerStep).toBe("stuck");
    expect(row.statusReason).toMatch(/refusing to sign/);
    expect(w.hsp.calls).not.toContain("finalize_payment");
    expect((await w.chain.getPayment(id)).state).toBe("Approved");
    expect(await w.chain.tokenBalance(w.fx.addr.agent)).toBe(0n);
  });
});

describe("a signature handed to HSP is never followed by a new quote too early", () => {
  test("code 30043 at finalize waits for the signature deadline before renewing", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    w.hsp.faults.expireNextFinalize = true;
    const payer = w.payer();
    await payer.tick();
    expect((await w.row(id)).payerStep).toBe("released"); // the signature may still be usable
    await payer.tick();
    expect(w.hsp.calls.filter((c) => c === "prepare_payment").length).toBe(1);
    w.clock.advance(6 * 60_000);
    await payer.tick(); // deadline passed, agent still holds the money: renew the same order
    expect((await w.row(id)).payerStep).toBe("ordered");
    await payer.tick();
    expect((await w.chain.getPayment(id)).state).toBe("Paid");
    expect(w.hsp.calls.filter((c) => c === "create_order").length).toBe(1);
  });
});
