import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Hex } from "viem";
import { runVendor } from "../../agents/vendor/vendor";
import { boot } from "../src/main";
import { startAnvil, treasuryFor, USD, type Fixture, type Role } from "./helpers/anvil";
import { testEnv, VENDOR_KEY } from "./helpers/config";

let fx: Fixture;
beforeAll(async () => {
  fx = await startAnvil();
});
afterAll(() => fx.stop());

describe("end-to-end with the HSP stand-in (SPEC.md end-to-end steps 3 to 6)", () => {
  test("5 USD is paid at once, 50 USD is paid after a vote, 30 USD is rejected", async () => {
    // The server starts first, so PUBLIC_URL (and so /pay.md) can name its real port.
    let handler: ((r: Request) => Response | Promise<Response>) | undefined;
    const server = Bun.serve({ port: 0, fetch: (r) => handler!(r) });
    const baseUrl = `http://127.0.0.1:${server.port}`;
    const b = await boot(testEnv(fx, { PUBLIC_URL: baseUrl }), { loopMs: 200, pollMs: 0, log: () => {} });
    handler = b.app.fetch;
    const chain = treasuryFor(fx);
    const vendorBefore = await chain.tokenBalance(fx.addr.vendor);

    const castVote = async (who: Role, id: string, support: boolean) => {
      const proposals = await (await fetch(`${baseUrl}/proposals`)).json();
      const p = proposals.find((x: { invoiceId: string }) => x.invoiceId === id);
      const m = p.typedData.message;
      const signature = await fx.accounts[who].signTypedData({
        domain: p.typedData.domain,
        types: p.typedData.types,
        primaryType: "Vote",
        message: { invoiceId: m.invoiceId as Hex, payee: m.payee, amount: BigInt(m.amount), purposeHash: m.purposeHash as Hex, support },
      });
      const res = await fetch(`${baseUrl}/proposals/${id}/vote`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ support, signature }),
      });
      if (!res.ok) throw new Error(`vote failed: ${await res.text()}`);
    };

    try {
      const results = await runVendor({
        baseUrl,
        key: VENDOR_KEY,
        payee: fx.addr.vendor,
        amounts: ["5", "50", "30"],
        pollMs: 200,
        timeoutMs: 60_000,
        log: () => {},
        onStatus: async (id, status, amount) => {
          if (status !== "voting") return;
          if (amount === "50") {
            await castVote("b50", id, true);
            await castVote("b20", id, true);
          }
          if (amount === "30") {
            await castVote("b30", id, false);
            await castVote("b20", id, false);
          }
        },
      });
      expect(results.map((r) => r.status)).toEqual(["paid", "paid", "rejected"]);
      const t = await (await fetch(`${baseUrl}/treasury`)).json();
      expect(t.budgetLeft.usd).toBe("15");
      expect(await chain.tokenBalance(fx.addr.vendor)).toBe(vendorBefore + 55n * USD);
    } finally {
      server.stop(true);
      await b.stop();
    }
  });
});
