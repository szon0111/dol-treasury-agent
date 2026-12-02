import { existsSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { LiveHsp, TOOL_INPUTS, parseChainConfig, schemaProblems } from "../src/hsp/live";
import { buildCartMandate } from "../src/hsp/cart";
import { HspError } from "../src/hsp/types";

type Answer = { isError?: boolean; body: unknown };
const ok = (body: unknown): Answer => ({ body });

/** A fake HSP MCP server with the expected input fields, minus `drop`. */
async function fakeHsp(answers: Partial<Record<keyof typeof TOOL_INPUTS, Answer>>, drop?: [string, string]) {
  const server = new McpServer({ name: "fake-hsp", version: "0" });
  for (const [tool, fields] of Object.entries(TOOL_INPUTS)) {
    const shape: Record<string, z.ZodTypeAny> = {};
    for (const f of fields) if (!(drop && drop[0] === tool && drop[1] === f)) shape[f] = z.any();
    server.registerTool(tool, { inputSchema: z.object(shape).strict() }, async () => {
      const a = answers[tool as keyof typeof TOOL_INPUTS] ?? ok({});
      return { isError: a.isError, content: [{ type: "text" as const, text: JSON.stringify(a.body) }] };
    });
  }
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  return clientSide;
}


const PICK = { chainId: 133, symbol: "USDC" };
const CHAIN = {
  networks: [
    { chain_id: 11155111, name: "sepolia" },
    { chain_id: 133, name: "hashkey-testnet" },
  ],
  tokens: [
    { address: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238", chain_id: 11155111, decimals: 6, payment_protocol: "eip3009", symbol: "USDC" },
    { address: "0x8fe3cb719ee4410e236cd6b72ab1fcdc06ef53c6", chain_id: 133, decimals: 6, payment_protocol: "eip3009", symbol: "USDC" },
    { address: "0x372325443233fEbaC1F6998aC750276468c83CC6", chain_id: 133, decimals: 6, payment_protocol: "permit2", symbol: "USDT" },
  ],
};
const VENDOR = "0x00000000000000000000000000000000000000AA";

describe("LiveHsp", () => {
  test("chooses the network by CHAIN_ID and the token by symbol", () => {
    expect(parseChainConfig(CHAIN, PICK)).toEqual({
      network: "hashkey-testnet", chainId: 133, token: "0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6",
      decimals: 6, protocol: "eip3009", symbol: "USDC",
    });
    expect(parseChainConfig(CHAIN, { chainId: 133, symbol: "USDT" }).protocol).toBe("permit2");
  });

  test("stops when the chain or the token is not listed", () => {
    expect(() => parseChainConfig(CHAIN, { chainId: 177, symbol: "USDC" })).toThrow("HSP lists no network with chain ID 177");
    expect(() => parseChainConfig(CHAIN, { chainId: 11155111, symbol: "USDT" })).toThrow("HSP lists no USDT token on chain 11155111");
  });

  test("maps the live answers", async () => {
    const t = await fakeHsp({
      get_chain_config: ok(CHAIN),
      create_order: ok({ flow_id: "f1", payment_request_id: "r1" }),
      prepare_payment: ok({
        eip712: { domain: {}, types: {}, primaryType: "X", message: { validBefore: "1900000000" } },
        token_total_raw: "5250000",
        quote_expires_at: "2026-12-01T00:05:00Z",
        cart_hash: "c",
        pay_to: VENDOR,
        payer: "0x0000000000000000000000000000000000000002",
        payment_payload: { p: 1 },
        payment_mandate_contents: { m: 1 },
      }),
      submit_payment: ok({ data: { status: "payment-submitted" } }),
    });
    const hsp = await LiveHsp.connect(t, undefined, PICK);
    expect((await hsp.getChainConfig()).token).toBe("0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6");
    expect(await hsp.createOrder({ merchantName: "onchaintom", payTo: VENDOR, cartMandate: {} })).toEqual({ flowId: "f1", paymentRequestId: "r1" });
    const prep = await hsp.preparePayment({ flowId: "f1", payer: "0x0000000000000000000000000000000000000002", protocol: "eip3009" });
    expect(prep.tokenTotalRaw).toBe(5_250_000n);
    expect(prep.quoteExpiresAt.toISOString()).toBe("2026-12-01T00:05:00.000Z");
    expect(prep.payTo).toBe(VENDOR);
    expect(await hsp.submitPayment({ paymentMandateJson: "{}" })).toEqual({ status: "payment-submitted" });
  });

  test("reads tx_signature and status_reason from payment", async () => {
    const t = await fakeHsp({
      query_payment: ok({ status: "payment-safe", attribution_verified: true, payment: { tx_signature: "0xabc", status_reason: "ok" } }),
    });
    const hsp = await LiveHsp.connect(t, undefined, PICK);
    expect(await hsp.queryPayment({ flowId: "f1", expectedMerchantName: "onchaintom" }))
      .toEqual({ status: "payment-safe", txSignature: "0xabc", attributionVerified: true, statusReason: "ok" });
  });

  test("submit with no status gives null", async () => {
    const t = await fakeHsp({ submit_payment: ok({ data: { request_id: "r1" } }) });
    const hsp = await LiveHsp.connect(t, undefined, PICK);
    expect(await hsp.submitPayment({ paymentMandateJson: "{}" })).toEqual({ status: null });
  });

  test("finalize sends exactly the live fields (no flow_id)", async () => {
    const t = await fakeHsp({ finalize_payment: ok({ payment_mandate_json: "{}" }) });
    const hsp = await LiveHsp.connect(t, undefined, PICK);
    expect(await hsp.finalizePayment({ flowId: "f1", signature: "0x01", cartHash: "c", paymentPayload: { a: 1 }, paymentMandateContents: { b: 2 } }))
      .toEqual({ paymentMandateJson: "{}" });
  });

  // The snapshot is HashKey's material and is kept out of the public repository; the check runs where it exists.
  const SNAPSHOT = new URL("../../docs/hsp/snapshot-20261201-1518-dol.txt", import.meta.url);
  test.skipIf(!existsSync(SNAPSHOT))("TOOL_INPUTS matches the live snapshot", async () => {
    const text = await Bun.file(SNAPSHOT).text();
    const tools = JSON.parse(text.split("\n").find((l) => l.startsWith("TOOLS "))!.slice(6));
    expect(schemaProblems(tools)).toEqual([]);
  });

  test("the cart mandate has the live shape and no purpose text", () => {
    const cfg = parseChainConfig(CHAIN, PICK);
    const cart = buildCartMandate({ invoiceId: "0xabc", amountUsd: "50", payTo: VENDOR, config: cfg, now: new Date("2026-12-01T00:00:00Z") });
    expect(cart).toEqual({
      contents: {
        id: "0xabc",
        user_cart_confirmation_required: false,
        payment_request: {
          method_data: [{
            supported_methods: "https://www.x402.org/",
            data: { x402Version: 2, network: "hashkey-testnet", chain_id: 133, contract_address: cfg.token, pay_to: VENDOR, coin: "USDC" },
          }],
          details: { id: "0xabc-1796083200", display_items: [], total: { label: "Dol payment", amount: { currency: "USD", value: "50.00" } } },
        },
        cart_expiry: "2026-12-01T00:15:00.000Z",
      },
    });
    const half = buildCartMandate({ invoiceId: "0xabc", amountUsd: "0.5", payTo: VENDOR, config: cfg, now: new Date("2026-12-01T00:00:00Z") });
    expect((half.contents as any).payment_request.details.total.amount.value).toBe("0.50");
    expect(() => buildCartMandate({ invoiceId: "0xabc", amountUsd: "5.005", payTo: VENDOR, config: cfg, now: new Date() })).toThrow();
  });

  test("stops and logs the live schemas when a field differs", async () => {
    const t = await fakeHsp({}, ["create_order", "cart_mandate"]);
    const logs: string[] = [];
    const err = await LiveHsp.connect(t, (s) => logs.push(s), PICK).catch((e) => e);
    expect(err).toBeInstanceOf(HspError);
    expect(err.message).toMatch(/create_order: no input field cart_mandate/);
    expect(logs.join("\n")).toMatch(/"name": "create_order"/);
  });

  test("an error answer becomes an HspError with the Gateway code", async () => {
    const t = await fakeHsp({ finalize_payment: { isError: true, body: { code: "30043", message: "quote expired" } } });
    const hsp = await LiveHsp.connect(t, undefined, PICK);
    const err = await hsp
      .finalizePayment({ flowId: "f", signature: "0x01", cartHash: "c", paymentPayload: {}, paymentMandateContents: {} })
      .catch((e) => e);
    expect(err).toBeInstanceOf(HspError);
    expect(err.code).toBe("30043");
  });

  test("a missing answer field names the keys it got", async () => {
    const t = await fakeHsp({ create_order: ok({ id: "x" }) });
    const hsp = await LiveHsp.connect(t, undefined, PICK);
    const err = await hsp.createOrder({ merchantName: "m", payTo: "0x0000000000000000000000000000000000000001", cartMandate: {} }).catch((e) => e);
    expect(err.message).toMatch(/none of flow_id; keys: id/);
  });
});
