// Plan 5 Task 2: reasons and mandates stored with relayed votes.
import { afterEach, expect, test } from "bun:test";
import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import type { Proposal } from "../scripts/backer-agent/agent";
import type { VoteNote } from "../src/http/backer";
import { noteMessage } from "../src/http/notes";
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

async function world() {
  fx = await startAnvil(); // funded and started: 50 / 30 / 20 USD, budget 20 USD
  let handler: ((r: Request) => Response | Promise<Response>) | undefined;
  const server = Bun.serve({ port: 0, fetch: (r) => handler!(r) });
  const baseUrl = `http://127.0.0.1:${server.port}`;
  const b = await boot(testEnv(fx, { PUBLIC_URL: baseUrl }), { loopMs: 200, pollMs: 0, log: () => {} });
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
  return { f: fx, baseUrl, invoice };
}


test("a relayed vote stores its reason, and a refused vote stores nothing", async () => {
  const { f, baseUrl, invoice } = await world();
  const id = await invoice("30", "200 flyers");
  const proposals = (await (await fetch(`${baseUrl}/proposals`)).json()) as Proposal[];
  const sign = (key: Hex, support: boolean) => {
    const m = proposals[0]!.typedData.message;
    return privateKeyToAccount(key).signTypedData({
      domain: proposals[0]!.typedData.domain, types: proposals[0]!.typedData.types, primaryType: "Vote",
      message: { invoiceId: m.invoiceId, payee: m.payee, amount: BigInt(m.amount), purposeHash: m.purposeHash, support },
    } as never);
  };
  const post = (body: object) => fetch(`${baseUrl}/proposals/${id}/vote`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const note = { reason: "Printing is allowed.", mandate: "Approve printing.", agent: "Agent A" };
  const noteBy = (key: Hex, support: boolean, n = note) => privateKeyToAccount(key).signMessage({ message: noteMessage(id, support, n) });
  // A note signed by someone other than the voter is refused before any transaction.
  const forged = await post({ support: true, signature: await sign(f.keys.b50, true), ...note, noteSignature: await noteBy(f.keys.vendor, true) });
  expect(forged.status).toBe(400);
  expect(((await forged.json()) as { error: string }).error).toBe("the note is not signed by the voter");
  // A note without a note signature is refused too.
  expect((await post({ support: true, signature: await sign(f.keys.b50, true), ...note })).status).toBe(400);
  expect((await post({ support: true, signature: await sign(f.keys.b50, true), ...note, noteSignature: await noteBy(f.keys.b50, true) })).status).toBe(200);
  expect((await post({ support: false, signature: await sign(f.keys.b50, false), reason: "second", noteSignature: await noteBy(f.keys.b50, false, { reason: "second" } as never) })).status).toBe(409);
  expect((await post({ support: false, signature: await sign(f.keys.vendor, false), reason: "stranger", noteSignature: await noteBy(f.keys.vendor, false, { reason: "stranger" } as never) })).status).toBe(403);
  const [p] = (await (await fetch(`${baseUrl}/proposals`)).json()) as { notes: VoteNote[] }[];
  expect(p!.notes).toHaveLength(1);
  expect(p!.notes[0]).toMatchObject({ voter: f.addr.b50, support: true, reason: "Printing is allowed.", mandate: "Approve printing.", agent: "Agent A" });
  expect(p!.notes[0]!.txHash).toMatch(/^0x[0-9a-f]{64}$/);
  const inv = (await (await fetch(`${baseUrl}/invoices/${id}`)).json()) as { votes: VoteNote[] };
  expect(inv.votes).toHaveLength(1);
  // Fable fix 2: the reasons stay readable after the proposal leaves /proposals.
  const t = (await (await fetch(`${baseUrl}/treasury`)).json()) as { payments: { invoiceId: string; votes: VoteNote[] }[] };
  expect(t.payments.find((x) => x.invoiceId === id)!.votes).toHaveLength(1);
}, 60_000);

test("a reason longer than 280 characters is refused", async () => {
  const { baseUrl, invoice } = await world();
  const id = await invoice("30", "200 flyers");
  const res = await fetch(`${baseUrl}/proposals/${id}/vote`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ support: true, signature: "0x00", reason: "x".repeat(281) }) });
  expect(res.status).toBe(400);
  expect(((await res.json()) as { error: string }).error).toContain("reason at most 280 characters");
}, 60_000);
