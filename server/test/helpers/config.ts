import { loadConfig, type Config } from "../../src/config";
import type { Fixture } from "./anvil";

export const VENDOR_KEY = "vendor-key-0123456789abcdef";

export function testEnv(fx: Fixture, over: Record<string, string> = {}): Record<string, string> {
  return {
    MERCHANT_NAME: "onchaintom",
    DATABASE_URL: "pglite:memory",
    RPC_URL: fx.rpcUrl,
    CHAIN_ID: String(fx.chainId),
    TREASURY_ADDRESS: fx.treasury,
    AGENT_KEY: fx.keys.agent,
    RELAYER_KEY: fx.keys.relayer,
    VENDOR_API_KEYS: VENDOR_KEY,
    PUBLIC_URL: "http://dol.test",
    ...over,
  };
}

export const testConfig = (fx: Fixture, over: Record<string, string> = {}): Config => loadConfig(testEnv(fx, over));
