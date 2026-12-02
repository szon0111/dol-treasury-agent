// GET /status: what an operator needs to see at a glance (Fable feature 3).
import { afterEach, expect, test } from "bun:test";
import { boot } from "../src/main";
import { startAnvil, type Fixture } from "./helpers/anvil";
import { testEnv, VENDOR_KEY } from "./helpers/config";

let fx: Fixture | undefined;
let stop: (() => Promise<void>) | undefined;
afterEach(async () => {
  await stop?.();
  stop = undefined;
  fx?.stop();
  fx = undefined;
});

async function world(over: Record<string, string> = {}) {
  fx = await startAnvil(); // funded and started: 50 / 30 / 20 USD, budget 20 USD
  let handler: ((r: Request) => Response | Promise<Response>) | undefined;
  const server = Bun.serve({ port: 0, fetch: (r) => handler!(r) });
  const baseUrl = `http://127.0.0.1:${server.port}`;
  const b = await boot(testEnv(fx, { PUBLIC_URL: baseUrl, ...over }), { loopMs: 200, pollMs: 0, log: () => {} });
  handler = b.app.fetch;
  stop = async () => {
    server.stop(true);
    await b.stop();
  };
  const invoice = async (amount: string, purpose: string) => {
    const res = await fetch(`${baseUrl}/invoices`, {
      method: "POST",
      headers: { authorization: `Bearer ${VENDOR_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ payee: fx!.addr.vendor, amount, purpose }),
    });
    return ((await res.json()) as { invoiceId: `0x${string}` }).invoiceId;
  };
  return { f: fx!, baseUrl, invoice };
}



test("/status reports the version, the chain head, the payer loop and the open and stuck invoices", async () => {
  const { baseUrl, invoice } = await world();
  await invoice("30", "200 flyers"); // goes to a vote: open
  await Bun.sleep(600); // let the loop run at least once (loopMs 200)
  const s = (await (await fetch(`${baseUrl}/status`)).json()) as {
    version: string; hspMode: string; chainId: number;
    chainHead: { number: number; ageSeconds: number };
    loop: { lastRunAt: string | null; failing: string[] };
    invoices: { open: number; stuck: number };
  };
  expect(s.version).toBe("0.2.0");
  expect(s.hspMode).toBe("standin");
  expect(s.chainId).toBe(31337);
  expect(s.chainHead.number).toBeGreaterThan(0);
  expect(s.chainHead.ageSeconds).toBeGreaterThanOrEqual(0);
  expect(Date.parse(s.loop.lastRunAt!)).toBeGreaterThan(Date.now() - 10_000);
  expect(s.loop.failing).toEqual([]); // names only: error messages stay in the server log
  expect(s.invoices).toEqual({ open: 1, stuck: 0 });
}, 60_000);
