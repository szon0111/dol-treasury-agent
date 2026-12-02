// v0.3: POST /proposals/:id/vote with `backer` (a delegate's relayed vote).
import { afterEach, expect, test } from "bun:test";
import type { Hono } from "hono";
import { zeroAddress, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { Treasury } from "../src/chain/treasury";
import { closeDb, openDb, type Db } from "../src/db/client";
import { voteNotes } from "../src/db/schema";
import { createApp } from "../src/http/app";
import { noteMessage } from "../src/http/notes";
import { startAnvil, treasuryFor, USD, type Fixture } from "./helpers/anvil";
import { testConfig, VENDOR_KEY } from "./helpers/config";

let fx: Fixture | undefined;
let db: Db | undefined;
afterEach(async () => {
  if (db) await closeDb(db);
  db = undefined;
  fx?.stop();
  fx = undefined;
});

// The delegate is a fresh key that is not a backer: the agent's own wallet.
const DELEGATE_KEY = "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba" as Hex;
const delegate = privateKeyToAccount(DELEGATE_KEY);

async function world() {
  const f = (fx = await startAnvil());
  db = await openDb("pglite:memory");
  const chain: Treasury = treasuryFor(f);
  const app: Hono = createApp({ cfg: testConfig(f), db, chain, decimals: 6 });
  const res = await app.request("/invoices", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${VENDOR_KEY}` },
    body: JSON.stringify({ payee: f.addr.vendor, amount: "50", purpose: "audit" }),
  });
  const { invoiceId: id } = (await res.json()) as { invoiceId: Hex };
  const proposal = async () => ((await (await app.request("/proposals")).json()) as any[]).find((p) => p.invoiceId === id);
  const p = await proposal();
  const signDelegate = (backer: Address, support: boolean, key: Hex = DELEGATE_KEY) => {
    const t = p.delegateTypedData;
    return privateKeyToAccount(key).signTypedData({
      domain: t.domain, types: t.types, primaryType: "DelegateVote",
      message: { ...t.message, amount: BigInt(t.message.amount), support, backer },
    });
  };
  const note = { reason: "Audits are in my mandate.", mandate: "Approve audits.", agent: "Agent for b30" };
  const noteBy = (support: boolean, key: Hex = DELEGATE_KEY) => privateKeyToAccount(key).signMessage({ message: noteMessage(id, support, note) });
  const post = async (body: object) => {
    const r = await app.request(`/proposals/${id}/vote`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as any };
  };
  return { f, chain, app, id, proposal, signDelegate, note, noteBy, post };
}

test("a delegate's signed vote is relayed with the backer's weight and a delegate-signed note", async () => {
  const { f, chain, id, proposal, signDelegate, note, noteBy, post } = await world();
  await f.write("b30", f.treasury, f.treasuryAbi, "setDelegate", [delegate.address]);
  const r = await post({ support: true, backer: f.addr.b30, signature: await signDelegate(f.addr.b30, true), ...note, noteSignature: await noteBy(true) });
  expect(r.status).toBe(200);
  expect(r.body.backer).toBe(f.addr.b30);
  expect(r.body.delegate).toBe(delegate.address);
  expect(r.body.txHash).toMatch(/^0x[0-9a-f]{64}$/);
  expect(r.body.yes.usd).toBe("30");
  expect(await chain.hasVoted(id, f.addr.b30)).toBe(true);
  const [stored] = await db!.select().from(voteNotes);
  expect(stored).toMatchObject({ voter: f.addr.b30, delegate: delegate.address, support: true, reason: note.reason });
  const notes = (await proposal()).notes;
  expect(notes).toHaveLength(1);
  expect(notes[0]).toMatchObject({ voter: f.addr.b30, delegate: delegate.address, agent: note.agent });
  // A second vote for the same backer is refused before any transaction.
  const again = await post({ support: false, backer: f.addr.b30, signature: await signDelegate(f.addr.b30, false) });
  expect(again.status).toBe(409);
  expect(again.body.error).toBe("this backer already voted");
}, 60_000);

test("a signer that is not the backer's delegate is refused with 403", async () => {
  const { f, signDelegate, post, chain, id } = await world();
  // No delegate set yet.
  let r = await post({ support: true, backer: f.addr.b30, signature: await signDelegate(f.addr.b30, true) });
  expect(r.status).toBe(403);
  expect(r.body.error).toBe("this address is not the backer's delegate");
  // A signature made for b50 cannot be used for b30.
  await f.write("b30", f.treasury, f.treasuryAbi, "setDelegate", [delegate.address]);
  r = await post({ support: true, backer: f.addr.b30, signature: await signDelegate(f.addr.b50, true) });
  expect(r.status).toBe(403);
  expect(r.body.error).toBe("this address is not the backer's delegate");
  // After a revocation the delegate cannot vote.
  await f.write("b30", f.treasury, f.treasuryAbi, "setDelegate", [zeroAddress]);
  r = await post({ support: true, backer: f.addr.b30, signature: await signDelegate(f.addr.b30, true) });
  expect(r.status).toBe(403);
  expect(await chain.hasVoted(id, f.addr.b30)).toBe(false);
}, 60_000);

test("a delegate's note must be signed by the delegate, not the backer", async () => {
  const { f, signDelegate, note, noteBy, post, chain, id } = await world();
  await f.write("b30", f.treasury, f.treasuryAbi, "setDelegate", [delegate.address]);
  const r = await post({ support: true, backer: f.addr.b30, signature: await signDelegate(f.addr.b30, true), ...note, noteSignature: await noteBy(true, f.keys.b30) });
  expect(r.status).toBe(400);
  expect(r.body.error).toBe("the note is not signed by the voter");
  expect(await chain.hasVoted(id, f.addr.b30)).toBe(false);
}, 60_000);

test("a delegate for an address with no deposit is refused", async () => {
  const { f, signDelegate, post } = await world();
  const r = await post({ support: true, backer: f.addr.vendor, signature: await signDelegate(f.addr.vendor, true) });
  // delegateOf(vendor) is zero, so the delegate check refuses first.
  expect(r.status).toBe(403);
}, 60_000);

test("a malformed backer address is refused with 400", async () => {
  const { signDelegate, post, f } = await world();
  const r = await post({ support: true, backer: "0x123", signature: await signDelegate(f.addr.b30, true) });
  expect(r.status).toBe(400);
}, 60_000);

test("a direct vote still works and reports backer = signer, delegate = null", async () => {
  const { f, proposal, post } = await world();
  const p = await proposal();
  const t = p.typedData;
  const signature = await f.accounts.b50.signTypedData({
    domain: t.domain, types: t.types, primaryType: "Vote", message: { ...t.message, amount: BigInt(t.message.amount), support: true },
  });
  const r = await post({ support: true, signature });
  expect(r.status).toBe(200);
  expect(r.body.backer).toBe(f.addr.b50);
  expect(r.body.delegate).toBeNull();
  expect(r.body.yes.usd).toBe(String(50n * USD / USD));
  expect((await proposal()).notes).toMatchObject([{ voter: f.addr.b50, delegate: null, reason: null }]);
}, 60_000);
