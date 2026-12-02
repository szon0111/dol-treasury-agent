import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { erc20Abi, maxUint256 } from "viem";
import { boot } from "../src/main";
import { startAnvil, type Fixture } from "./helpers/anvil";
import { testEnv } from "./helpers/config";

let fx: Fixture;
beforeAll(async () => {
  fx = await startAnvil();
});
afterAll(() => fx.stop());

describe("boot", () => {
  test("starts in stand-in mode and serves /healthz and /treasury", async () => {
    const b = await boot(testEnv(fx), { loopMs: 100, pollMs: 0 });
    try {
      expect((await b.app.request("/healthz")).status).toBe(200);
      expect((await (await b.app.request("/treasury")).json()).phase).toBe("Operating");
    } finally {
      await b.stop();
    }
  });

  test("refuses to start against the wrong chain", async () => {
    await expect(boot(testEnv(fx, { CHAIN_ID: "1" }))).rejects.toThrow(/chain/);
  });

  test("refuses an agent key that is not the treasury's agent", async () => {
    await expect(boot(testEnv(fx, { AGENT_KEY: fx.keys.vendor }))).rejects.toThrow(/treasury's agent/);
  });

  test("refuses to start without the agent's standing allowance", async () => {
    await fx.write("agent", fx.token, erc20Abi, "approve", [fx.treasury, 0n]);
    try {
      await expect(boot(testEnv(fx))).rejects.toThrow(/setup-agent/);
    } finally {
      await fx.write("agent", fx.token, erc20Abi, "approve", [fx.treasury, maxUint256]);
    }
  });
});
