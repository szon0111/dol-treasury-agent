import { describe, expect, test } from "bun:test";
import type { Address } from "viem";
import { orderProblem, typedDataProblem } from "../src/payer/checkTypedData";
import type { ChainConfig, Prepared } from "../src/hsp/types";

const TOKEN = "0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6" as Address;
const AGENT = "0x04B2c5B7182d2875417F7be243e72c6B3B32b796" as Address;
const PAYEE = "0x00000000000000000000000000000000000000AA" as Address;
const OTHER = "0x00000000000000000000000000000000000000BB" as Address;
const config: ChainConfig = { network: "hashkey-testnet", chainId: 133, token: TOKEN, decimals: 6, protocol: "eip3009", symbol: "USDC" };
const NOW = Date.parse("2026-12-01T00:00:00Z");

function prep(to: Address, payTo: Address = to): Prepared {
  return {
    eip712: {
      domain: { chainId: 133, verifyingContract: TOKEN },
      types: {},
      primaryType: "TransferWithAuthorization",
      message: { from: AGENT, to, value: "5000000", validAfter: "0", validBefore: String(NOW / 1000 + 300), nonce: "0x01" },
    },
    tokenTotalRaw: 5_000_000n,
    quoteExpiresAt: new Date(NOW + 300_000),
    cartHash: "c",
    paymentPayload: {},
    paymentMandateContents: {},
    payTo,
  };
}

describe("before signing", () => {
  test("accepts a transfer of token_total_raw to the payee", () => {
    expect(typedDataProblem(prep(PAYEE), { agent: AGENT, payee: PAYEE, config, nowMs: NOW })).toBeNull();
  });
  test("refuses a transfer to an address that is not the payee", () => {
    expect(typedDataProblem(prep(OTHER, PAYEE), { agent: AGENT, payee: PAYEE, config, nowMs: NOW })).toBe("message.to is not the payee");
  });
  test("refuses when HSP's pay_to is not the payee", () => {
    expect(typedDataProblem(prep(PAYEE, OTHER), { agent: AGENT, payee: PAYEE, config, nowMs: NOW })).toBe("HSP pay_to is not the payee");
  });
  test("accepts live HSP's validBefore of prepare time + 3600 s (Sepolia, 2 Dec 2026)", () => {
    const p = prep(PAYEE);
    p.eip712.message.validBefore = String(NOW / 1000 + 3600);
    expect(typedDataProblem(p, { agent: AGENT, payee: PAYEE, config, nowMs: NOW })).toBeNull();
  });
  test("refuses a signature deadline more than 61 minutes away", () => {
    const p = prep(PAYEE);
    p.eip712.message.validBefore = String(NOW / 1000 + 61 * 60 + 1);
    expect(typedDataProblem(p, { agent: AGENT, payee: PAYEE, config, nowMs: NOW })).toBe("signature deadline is more than 61 minutes away");
  });
  test("refuses Permit2: its recipient is not in the signed data", () => {
    expect(typedDataProblem(prep(PAYEE), { agent: AGENT, payee: PAYEE, config: { ...config, protocol: "permit2" }, nowMs: NOW }))
      .toBe("only eip3009 is accepted in live mode: a Permit2 signature does not name the recipient");
  });
  test("get_order must show the payee, the chain and the token", () => {
    const order = { method_data: [{ data: { pay_to: PAYEE, chain_id: 133, contract_address: TOKEN.toLowerCase() } }] };
    expect(orderProblem(order, { payee: PAYEE, config })).toBeNull();
    expect(orderProblem({ method_data: [{ pay_to: PAYEE, chain_id: 133, contract_address: TOKEN }] }, { payee: PAYEE, config })).toBeNull();
    expect(orderProblem({ method_data: [{ data: { pay_to: OTHER, chain_id: 133, contract_address: TOKEN } }] }, { payee: PAYEE, config }))
      .toBe("order pay_to is not the payee");
    expect(orderProblem({ method_data: [{ data: { pay_to: PAYEE, chain_id: 1, contract_address: TOKEN } }] }, { payee: PAYEE, config }))
      .toBe("order chain_id is not 133");
    expect(orderProblem({ method_data: [{ data: { pay_to: PAYEE, chain_id: 133, contract_address: OTHER } }] }, { payee: PAYEE, config }))
      .toBe(`order token is not ${TOKEN}`);
    expect(orderProblem({}, { payee: PAYEE, config })).toBe("order has no method_data");
  });
});
