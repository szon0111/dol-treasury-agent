// Plan 5 Task 3: the guest invoice desk (with Fable fixes 3 to 6).
import { afterEach, expect, test } from "bun:test";
import { getAddress } from "viem";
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


const CODE = "judge-code-123";
const DESK = { GUEST_DESK_MAX_USD: "30", GUEST_DESK_CODE: CODE, GUEST_DEFAULT_PAYEE: "0x00000000000000000000000000000000000000cc" };
const PAYEE = "0x00000000000000000000000000000000000000AA";
const guest = (baseUrl: string, body: Record<string, unknown>, ip = "1.2.3.4") =>
  fetch(`${baseUrl}/guest/invoices`, { method: "POST", headers: { "content-type": "application/json", "fly-client-ip": ip }, body: JSON.stringify({ code: CODE, payee: PAYEE, purpose: "hello", ...body }) });
const err = async (r: Response) => ((await r.json()) as { error: string }).error;

test("the desk is off unless both the maximum and the code are set", async () => {
  const { baseUrl } = await world({ GUEST_DESK_MAX_USD: "30" });
  expect((await guest(baseUrl, { amount: "25" })).status).toBe(404);
  expect(((await (await fetch(`${baseUrl}/treasury`)).json()) as { guestDesk: unknown }).guestDesk).toBeNull();
}, 60_000);

test("a wrong or missing code is refused", async () => {
  const { baseUrl } = await world(DESK);
  expect((await guest(baseUrl, { amount: "25", code: "wrong" })).status).toBe(403);
  expect((await guest(baseUrl, { amount: "25", code: undefined })).status).toBe(403);
}, 60_000);

test("a guest invoice must be above the budget left, so it always goes to a vote", async () => {
  const { baseUrl } = await world(DESK);
  const low = await guest(baseUrl, { amount: "20" });
  expect(low.status).toBe(422);
  expect(await err(low)).toBe("a guest invoice must be more than the budget left (20 USD), so that backers vote on it");
  const r = await guest(baseUrl, { amount: "25" });
  expect(r.status).toBe(201);
  expect(((await r.json()) as { status: string }).status).toBe("voting");
}, 60_000);

test("above the desk maximum, a long purpose and a system payee are refused", async () => {
  const { f, baseUrl } = await world(DESK);
  expect(await err(await guest(baseUrl, { amount: "31" }))).toBe("the guest desk accepts at most 30 USD");
  expect((await guest(baseUrl, { amount: "25", purpose: "x".repeat(501) })).status).toBe(400);
  for (const a of [f.addr.agent, f.addr.relayer, f.treasury, f.token, f.addr.founder]) {
    const r = await guest(baseUrl, { amount: "25", payee: a });
    expect(r.status).toBe(422);
    expect(await err(r)).toBe("this payee address is not allowed");
  }
}, 60_000);

test("with no payee, the invoice goes to the default payee", async () => {
  const { baseUrl } = await world(DESK);
  const r = await guest(baseUrl, { amount: "25", payee: undefined });
  expect(r.status).toBe(201);
  const id = ((await r.json()) as { invoiceId: string }).invoiceId;
  expect(((await (await fetch(`${baseUrl}/invoices/${id}`)).json()) as { payee: string }).payee).toBe(getAddress("0x00000000000000000000000000000000000000cc"));
}, 60_000);

test("only one guest invoice can be open, even when two arrive together", async () => {
  const { baseUrl } = await world(DESK);
  const [a, b] = await Promise.all([guest(baseUrl, { amount: "25" }), guest(baseUrl, { amount: "26" }, "5.6.7.8")]);
  expect([a.status, b.status].sort()).toEqual([201, 409]);
  const second = [a, b].find((r) => r.status === 409)!;
  expect(await err(second)).toBe("a guest invoice is already open; wait until it is decided");
}, 60_000);

test("/treasury shows the desk maximum but never the code", async () => {
  const { baseUrl } = await world(DESK);
  const t = await (await fetch(`${baseUrl}/treasury`)).text();
  expect(JSON.parse(t).guestDesk).toEqual({ maxUsd: "30" });
  expect(t).not.toContain(CODE);
}, 60_000);

test("a vendor invoice cannot name a system address as the payee either", async () => {
  const { f, baseUrl } = await world();
  for (const a of [f.addr.agent, f.addr.relayer, f.treasury, f.token, f.addr.founder]) {
    const r = await fetch(`${baseUrl}/invoices`, {
      method: "POST",
      headers: { authorization: `Bearer ${VENDOR_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ payee: a, amount: "5", purpose: "x" }),
    });
    expect(r.status).toBe(422);
    expect(await err(r)).toBe("this payee address is not allowed");
  }
}, 60_000);
