import { afterEach, describe, expect, test } from "bun:test";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { LiveHsp, TOOL_INPUTS } from "../src/hsp/live";
import { HspError, type HspStatus } from "../src/hsp/types";
import { SERVE_IDLE_TIMEOUT_S } from "../src/main";
import { withOverrides } from "./helpers/wrap";
import { makeWorld, type World } from "./helpers/world";

// Final review of Plan 2 (Fable): C1, I1, I2, I3.
let w: World;
afterEach(() => w?.stop());
const SIX_MINUTES = 6 * 60_000;
const count = (calls: string[], tool: string) => calls.filter((c) => c === tool).length;

describe("C1: no state the payer can never leave", () => {
  test("a submit that fails forever is returned after the signature deadline", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    const hsp = withOverrides(w.hsp, {
      submitPayment: async () => {
        throw new Error("mandate expired");
      },
    });
    const payer = w.payer("p1", { hsp });
    await payer.tick();
    expect((await w.row(id)).payerStep).toBe("signed");
    w.clock.advance(SIX_MINUTES);
    await payer.tick();
    expect((await w.row(id)).payerStep).toBe("returned");
    expect((await w.chain.getPayment(id)).state).toBe("Approved");
  });

  test("a status that never ends is returned after the deadline while the agent holds the money", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    w.hsp.faults.failNextPayment = true; // nothing is paid
    const hsp = withOverrides(w.hsp, {
      queryPayment: async () => ({ status: "payment-processing" as HspStatus }),
    });
    const payer = w.payer("p1", { hsp });
    await payer.tick();
    w.clock.advance(SIX_MINUTES);
    await payer.tick();
    expect((await w.row(id)).payerStep).toBe("returned");
  });

  test("a query that always throws is returned after the deadline while the agent holds the money", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    w.hsp.faults.failNextPayment = true;
    const hsp = withOverrides(w.hsp, {
      queryPayment: async () => {
        throw new Error("gateway down");
      },
    });
    const payer = w.payer("p1", { hsp });
    await payer.tick();
    w.clock.advance(SIX_MINUTES);
    await payer.tick();
    expect((await w.row(id)).payerStep).toBe("returned");
  });

  test("a status that never ends is never returned when the money left the agent wallet", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    const hsp = withOverrides(w.hsp, {
      queryPayment: async () => ({ status: "payment-processing" as HspStatus }),
    });
    const payer = w.payer("p1", { hsp });
    await payer.tick();
    w.clock.advance(SIX_MINUTES);
    await payer.tick();
    expect((await w.row(id)).payerStep).toBe("submitted");
    expect((await w.chain.getPayment(id)).state).toBe("Released");
  });
});

describe("I1: slow chain requests are not cut off", () => {
  test("the HTTP idle timeout is long enough for a receipt", () => {
    expect(SERVE_IDLE_TIMEOUT_S).toBeGreaterThanOrEqual(60);
  });

  test("the chain client polls for receipts every second", async () => {
    w = await makeWorld();
    expect(w.chain.pub.pollingInterval).toBe(1_000);
  });
});

describe("I2: create_order never repeats without limit", () => {
  test("an answer without flow_id is not a clean refusal", async () => {
    const server = new McpServer({ name: "fake-hsp", version: "0" });
    for (const [tool, fields] of Object.entries(TOOL_INPUTS)) {
      const shape: Record<string, z.ZodTypeAny> = {};
      for (const f of fields) shape[f] = z.any();
      server.registerTool(tool, { inputSchema: shape }, async () => ({ content: [{ type: "text" as const, text: JSON.stringify({ id: "x" }) }] }));
    }
    const [c, s] = InMemoryTransport.createLinkedPair();
    await server.connect(s);
    const hsp = await LiveHsp.connect(c);
    const err = await hsp.createOrder({ merchantName: "m", payTo: "0x0000000000000000000000000000000000000001", cartMandate: {} }).catch((e) => e);
    expect(err).not.toBeInstanceOf(HspError);
  });

  test("three refusals of create_order mark the invoice stuck", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    let calls = 0;
    const hsp = withOverrides(w.hsp, {
      createOrder: async () => {
        calls += 1;
        throw new HspError("refused", "40001");
      },
    });
    const payer = w.payer("p1", { hsp });
    for (let i = 0; i < 5; i++) await payer.tick();
    expect(calls).toBe(3);
    expect(w.hsp.calls).not.toContain("prepare_payment");
    const row = await w.row(id);
    expect(row.payerStep).toBe("stuck");
    expect(row.statusReason).toMatch(/refused create_order 3 times/);
  });
});

describe("I3: the return decision keeps a margin for clock drift", () => {
  test("no return within 60 seconds after the signature deadline", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    w.hsp.faults.failNextPayment = true;
    const payer = w.payer();
    await payer.tick();
    w.clock.advance(5 * 60_000 + 30_000); // past the deadline by 30 s
    await payer.tick();
    expect((await w.row(id)).payerStep).toBe("submitted");
    w.clock.advance(60_000);
    await payer.tick();
    expect((await w.row(id)).payerStep).toBe("returned");
    expect(count(w.hsp.calls, "create_order")).toBe(1);
  });
});
