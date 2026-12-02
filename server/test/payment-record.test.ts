// The payment record: one invoice with its on-chain records and votes (Fable feature 1).
import { afterEach, expect, test } from "bun:test";
import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import type { Proposal } from "../scripts/backer-agent/agent";
import type { InvoiceRecord, VoteNote } from "../src/http/backer";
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



test("an invoice's record carries the four on-chain records and each vote's weight", async () => {
  const { f, baseUrl, invoice } = await world();
  const paid = await invoice("5", "Seoul Print Co. agent: 50 flyers");
  let rec: InvoiceRecord | undefined;
  for (let i = 0; i < 60; i++) {
    rec = (await (await fetch(`${baseUrl}/invoices/${paid}`)).json()) as InvoiceRecord;
    if (rec.status === "paid") break;
    await Bun.sleep(250);
  }
  expect(rec!.status).toBe("paid");
  const hex = /^0x[0-9a-f]{64}$/;
  expect(rec!.record.requestTxHash).toMatch(hex);
  expect(rec!.record.releaseTxHash).toMatch(hex);
  expect(rec!.record.paymentTxHash).toMatch(hex);
  expect(rec!.record.settleTxHash).toMatch(hex);
  expect(rec!.record.returnTxHash).toBeNull();
  expect(rec!.record.state).toBe("Paid");
  expect(rec!.record.releasedAmount.usd).toBe("5");
  expect(rec!.votes).toEqual([]);

  const voting = await invoice("30", "200 flyers");
  const [p] = (await (await fetch(`${baseUrl}/proposals`)).json()) as Proposal[];
  const m = p!.typedData.message;
  const signature = await privateKeyToAccount(f.keys.b50).signTypedData({
    domain: p!.typedData.domain, types: p!.typedData.types, primaryType: "Vote",
    message: { invoiceId: m.invoiceId, payee: m.payee, amount: BigInt(m.amount), purposeHash: m.purposeHash, support: true },
  } as never);
  await fetch(`${baseUrl}/proposals/${voting}/vote`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ support: true, signature }) });
  const r2 = (await (await fetch(`${baseUrl}/invoices/${voting}`)).json()) as InvoiceRecord;
  expect(r2.votes).toHaveLength(1);
  expect(r2.votes[0]).toMatchObject({ voter: f.addr.b50, support: true, reason: null, weight: { usd: "50" } });
  expect(r2.record.state).toBe("Voting");
  expect(r2.record.yes.usd).toBe("50");
  expect(r2.record.totalContributed.usd).toBe("100");
  // The record never exposes the HSP log, the signed mandate JSON or the lock.
  const text = JSON.stringify(r2);
  for (const k of ["paymentMandateJson", "lockedBy", "hsp_events", "signature"]) expect(text).not.toContain(k);
}, 90_000);
