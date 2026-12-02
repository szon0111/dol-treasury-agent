import { describe, expect, test } from "bun:test";
import { loadConfig } from "../src/config";

const base = {
  MERCHANT_NAME: "onchaintom",
  DATABASE_URL: "pglite:memory",
  RPC_URL: "http://127.0.0.1:8545",
  CHAIN_ID: "31337",
  TREASURY_ADDRESS: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  AGENT_KEY: `0x${"11".repeat(32)}`,
  RELAYER_KEY: `0x${"22".repeat(32)}`,
  VENDOR_API_KEYS: `${"k".repeat(24)}, ${"v".repeat(30)}`,
};

describe("loadConfig", () => {
  test("parses settings and defaults", () => {
    const c = loadConfig(base);
    expect(c.HSP_MODE).toBe("standin");
    expect(c.CHAIN_ID).toBe(31337);
    expect(c.VENDOR_RATE_LIMIT_PER_HOUR).toBe(60);
    expect(c.vendorKeys).toEqual(["k".repeat(24), "v".repeat(30)]);
    expect(c.allowSplitNetworks).toBe(false);
  });

  test("refuses a missing MERCHANT_NAME", () => {
    const { MERCHANT_NAME: _, ...rest } = base;
    expect(() => loadConfig(rest)).toThrow(/MERCHANT_NAME/);
  });

  test("refuses MERCHANT_NAME with outer spaces", () => {
    expect(() => loadConfig({ ...base, MERCHANT_NAME: " onchaintom" })).toThrow(/leading or trailing/);
  });

  test("refuses one wallet for agent and relayer", () => {
    expect(() => loadConfig({ ...base, RELAYER_KEY: base.AGENT_KEY })).toThrow(/different wallets/);
  });

  test("refuses a bad treasury address", () => {
    expect(() => loadConfig({ ...base, TREASURY_ADDRESS: "0x123" })).toThrow(/TREASURY_ADDRESS/);
  });

  test("refuses a short vendor key", () => {
    expect(() => loadConfig({ ...base, VENDOR_API_KEYS: "short" })).toThrow(/at least 24/);
  });
});
