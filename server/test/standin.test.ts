import { beforeEach, describe, expect, test } from "bun:test";
import type { Address, Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { closeDb, openDb } from "../src/db/client";
import { hspEvents } from "../src/db/schema";
import { buildCartMandate } from "../src/hsp/cart";
import { logged } from "../src/hsp/log";
import { StandInHsp } from "../src/hsp/standin";
import { HspError, signatureDeadline } from "../src/hsp/types";

const payer = privateKeyToAccount(generatePrivateKey());
const vendor = "0x000000000000000000000000000000000000beef" as Address;
const token = "0x0000000000000000000000000000000000000abc" as Address;
const PAID = `0x${"ab".repeat(32)}` as Hex;

let clock: number;
let paid: { to: Address; amount: bigint }[];
let hsp: StandInHsp;

beforeEach(() => {
  clock = Date.parse("2026-12-01T00:00:00Z");
  paid = [];
  hsp = new StandInHsp({
    chainId: 133, token, decimals: 6, now: () => new Date(clock),
    pay: async (to, amount) => {
      paid.push({ to, amount });
      return PAID;
    },
  });
});

async function orderAndPrepare(amountUsd = "5") {
  const config = await hsp.getChainConfig();
  const cartMandate = buildCartMandate({ invoiceId: `0x${"01".repeat(32)}`, amountUsd, payTo: vendor, config, now: new Date(clock) });
  const { flowId } = await hsp.createOrder({ merchantName: "onchaintom", payTo: vendor, cartMandate });
  const prep = await hsp.preparePayment({ flowId, payer: payer.address, protocol: config.protocol });
  return { flowId, prep };
}

async function finalize(flowId: string, prep: Awaited<ReturnType<typeof orderAndPrepare>>["prep"], signature?: Hex) {
  const sig = signature ?? (await payer.signTypedData(prep.eip712 as never));
  return hsp.finalizePayment({ flowId, signature: sig, cartHash: prep.cartHash, paymentPayload: prep.paymentPayload, paymentMandateContents: prep.paymentMandateContents });
}

describe("StandInHsp", () => {
  test("the stand-in reads the amount from the live cart shape and returns pay_to", async () => {
    expect((await hsp.getChainConfig()).symbol).toBe("USDC");
    const { prep } = await orderAndPrepare("5.25");
    expect(prep.tokenTotalRaw).toBe(5_250_000n);
    expect(prep.payTo).toBe(vendor);
  });

  test("a full payment ends payment-safe with the real transfer hash", async () => {
    const { flowId, prep } = await orderAndPrepare("5.25");
    expect(prep.tokenTotalRaw).toBe(5_250_000n);
    expect(signatureDeadline(prep.eip712).getTime()).toBe(clock + 5 * 60_000);
    const { paymentMandateJson } = await finalize(flowId, prep);
    await hsp.submitPayment({ paymentMandateJson });
    expect(paid).toEqual([{ to: vendor, amount: 5_250_000n }]);
    const q = await hsp.queryPayment({ flowId, expectedMerchantName: "onchaintom" });
    expect(q).toEqual({ status: "payment-safe", txSignature: PAID, attributionVerified: true });
    expect(hsp.calls).toEqual(["get_chain_config", "create_order", "prepare_payment", "finalize_payment", "submit_payment", "query_payment"]);
  });

  test("attribution is false for another merchant name", async () => {
    const { flowId, prep } = await orderAndPrepare();
    await hsp.submitPayment(await finalize(flowId, prep));
    expect((await hsp.queryPayment({ flowId, expectedMerchantName: "someone" })).attributionVerified).toBe(false);
  });

  test("a signature from another wallet is refused", async () => {
    const { flowId, prep } = await orderAndPrepare();
    const other = privateKeyToAccount(generatePrivateKey());
    const err = await finalize(flowId, prep, await other.signTypedData(prep.eip712 as never)).catch((e) => e);
    expect(err).toBeInstanceOf(HspError);
    expect(err.code).toBe("30001");
  });

  test("a signature is never accepted twice", async () => {
    const { flowId, prep } = await orderAndPrepare();
    const sig = await payer.signTypedData(prep.eip712 as never);
    await finalize(flowId, prep, sig);
    expect((await finalize(flowId, prep, sig).catch((e) => e)).code).toBe("30044");
  });

  test("expireNextFinalize returns code 30043 once", async () => {
    const { flowId, prep } = await orderAndPrepare();
    hsp.faults.expireNextFinalize = true;
    expect((await finalize(flowId, prep).catch((e) => e)).code).toBe("30043");
    expect(hsp.faults.expireNextFinalize).toBe(false);
  });

  test("a quote older than 5 minutes returns code 30043", async () => {
    const { flowId, prep } = await orderAndPrepare();
    clock += 5 * 60_000 + 1;
    expect((await finalize(flowId, prep).catch((e) => e)).code).toBe("30043");
  });

  test("failNextPayment moves no money and reports payment-failed", async () => {
    const { flowId, prep } = await orderAndPrepare();
    hsp.faults.failNextPayment = true;
    await hsp.submitPayment(await finalize(flowId, prep));
    expect(paid).toEqual([]);
    expect((await hsp.queryPayment({ flowId, expectedMerchantName: "onchaintom" })).status).toBe("payment-failed");
  });

  test("timeoutPolls reports payment-timeout first, then payment-safe", async () => {
    const { flowId, prep } = await orderAndPrepare();
    hsp.faults.timeoutPolls = 2;
    await hsp.submitPayment(await finalize(flowId, prep));
    const q = () => hsp.queryPayment({ flowId, expectedMerchantName: "onchaintom" });
    expect((await q()).status).toBe("payment-timeout");
    expect((await q()).status).toBe("payment-timeout");
    expect((await q()).status).toBe("payment-safe");
  });

  test("a repeated submit pays once", async () => {
    const { flowId, prep } = await orderAndPrepare();
    const fin = await finalize(flowId, prep);
    await hsp.submitPayment(fin);
    await hsp.submitPayment(fin);
    expect(paid.length).toBe(1);
  });

  test("feeBps raises the quote", async () => {
    hsp = new StandInHsp({ chainId: 133, token, decimals: 6, feeBps: 1000, pay: async () => PAID });
    const { prep } = await orderAndPrepare("10");
    expect(prep.tokenTotalRaw).toBe(11_000_000n);
  });
});

describe("logged", () => {
  test("writes one hsp_events row per call, with errors and codes", async () => {
    const db = await openDb("pglite:memory");
    await logged(db, "0x01", "create_order", { a: 1n }, async () => ({ flowId: "f" }));
    await logged(db, "0x01", "finalize_payment", {}, async () => {
      throw new HspError("quote expired", "30043");
    }).catch(() => {});
    const rows = await db.select().from(hspEvents);
    expect(rows.map((r) => [r.tool, r.gatewayCode])).toEqual([["create_order", null], ["finalize_payment", "30043"]]);
    expect(rows[0]!.request).toEqual({ a: "1" });
    await closeDb(db);
  });
});
