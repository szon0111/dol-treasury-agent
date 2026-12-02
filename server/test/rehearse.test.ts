import { afterEach, describe, expect, test } from "bun:test";
import { erc20Abi, maxUint256, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { MINT_ABI, rehearse, toMarkdown, type Actor, type PersonTask, type RehearseOptions } from "../scripts/rehearse/run";
import { treasuryAbi } from "../src/chain/abi";
import { boot } from "../src/main";
import { startAnvil, USD, type Fixture } from "./helpers/anvil";
import { testEnv, VENDOR_KEY } from "./helpers/config";

let fx: Fixture | undefined;
let stopServer: (() => Promise<void>) | undefined;
afterEach(async () => {
  await stopServer?.();
  stopServer = undefined;
  fx?.stop();
  fx = undefined;
});

async function world(o: { fund?: boolean; budget?: bigint } = {}) {
  fx = await startAnvil({ fund: o.fund ?? false, budget: o.budget });
  let handler: ((r: Request) => Response | Promise<Response>) | undefined;
  const server = Bun.serve({ port: 0, fetch: (r) => handler!(r) });
  const baseUrl = `http://127.0.0.1:${server.port}`;
  const b = await boot(testEnv(fx, { PUBLIC_URL: baseUrl }), { loopMs: 200, pollMs: 0, log: () => {} });
  handler = b.app.fetch;
  stopServer = async () => {
    server.stop(true);
    await b.stop();
  };
  const f = fx;
  const opts = (backers: RehearseOptions["backers"], over: Partial<RehearseOptions> = {}): RehearseOptions => ({
    baseUrl,
    rpcUrl: f.rpcUrl,
    chainId: f.chainId,
    founderKey: f.keys.founder,
    vendorKey: VENDOR_KEY,
    vendorPayee: f.addr.vendor,
    backers,
    pollMs: 200,
    // Anvil: "waiting" moves the chain clock instead of the wall clock.
    sleep: async (ms) => f.warp(Math.max(1, Math.ceil(ms / 1000))),
    log: () => {},
    ...over,
  });
  return { f, opts };
}

const scripted = (f: Fixture, name: "b50" | "b30" | "b20"): Actor => ({ address: f.addr[name], key: f.keys[name] });

describe("rehearse", () => {
  test("all three backers scripted", async () => {
    const { f, opts } = await world();
    const emptyKey = generatePrivateKey(); // b30 starts with no fee token (Review Focus 4)
    const r = await rehearse(opts({ b50: scripted(f, "b50"), b30: { address: privateKeyToAccount(emptyKey).address, key: emptyKey }, b20: scripted(f, "b20") }));
    for (const c of r.checks) expect(`${c.name}: ${c.ok}`).toBe(`${c.name}: true`);
    expect(r.checks.length).toBe(7);
    const names = r.steps.map((s) => s.step);
    expect(names).toContain("b30 gas");
    expect(names).toContain("closeFunding");
    expect(names).toContain("start");
    expect(r.steps.filter((s) => s.step.includes("approve 50 USD") || s.step.includes("reject 30 USD")).every((s) => s.tx)).toBe(true);
    // Review Focus 5: each payment hash is the one the server reported.
    for (const s of r.steps.filter((x) => x.step.endsWith("payment (HSP stand-in)"))) {
      const row = await (await fetch(`${opts({} as never).baseUrl}/invoices/${s.invoiceId}`)).json();
      expect(s.tx).toBe(row.paymentTxHash);
    }
    expect(toMarkdown(r)).toContain("| closeFunding |");
  }, 120_000);

  test("the 20 USD backer is a person with a browser wallet", async () => {
    const { f, opts } = await world();
    const tasks: string[] = [];
    const person = async (t: PersonTask, done: () => Promise<boolean>) => {
      tasks.push(t.kind);
      if (t.kind === "deposit") {
        await f.write("b20", f.token, MINT_ABI, "mint", [f.addr.b20, 20n * USD]);
        await f.write("b20", f.token, erc20Abi, "approve", [f.treasury, maxUint256]);
        await f.write("b20", f.treasury, treasuryAbi, "deposit", [20n * USD]);
      } else {
        await f.write("b20", f.treasury, treasuryAbi, "vote", [t.invoiceId, t.support]);
      }
      expect(await done()).toBe(true);
    };
    const r = await rehearse(opts({ b50: scripted(f, "b50"), b30: scripted(f, "b30"), b20: { address: f.addr.b20 } }, { waitForPerson: person }));
    expect(tasks).toEqual(["deposit", "vote", "vote"]);
    expect(r.checks.every((c) => c.ok)).toBe(true);
    const browser = r.steps.filter((s) => s.note === "done in the browser");
    expect(browser.length).toBe(3);
    expect(browser.every((s) => s.tx)).toBe(true); // hashes read from the Deposited and Voted events
  }, 120_000);

  test("a backer who already deposited is skipped", async () => {
    const { f, opts } = await world();
    await f.write("b50", f.token, MINT_ABI, "mint", [f.addr.b50, 50n * USD]);
    await f.write("b50", f.token, erc20Abi, "approve", [f.treasury, maxUint256]);
    await f.write("b50", f.treasury, treasuryAbi, "deposit", [50n * USD]);
    const r = await rehearse(opts({ b50: scripted(f, "b50"), b30: scripted(f, "b30"), b20: scripted(f, "b20") }));
    expect(r.steps.find((s) => s.step === "b50 deposit")?.note).toBe("already deposited");
    expect(r.checks.every((c) => c.ok)).toBe(true);
  }, 120_000);

  test("a wrong vendor key stops the run before any transaction", async () => {
    const { f, opts } = await world();
    await expect(
      rehearse(opts({ b50: scripted(f, "b50"), b30: scripted(f, "b30"), b20: scripted(f, "b20") }, { vendorKey: "wrong-key-0123456789abcdefghij" })),
    ).rejects.toThrow(/vendor key.*401.*no transaction/);
    const t = await (await fetch(`${opts({} as never).baseUrl}/treasury`)).json();
    expect(t.totalContributed.raw).toBe("0");
  }, 60_000);

  test("a wrong deposit stops the run before closeFunding", async () => {
    const { f, opts } = await world();
    await f.write("b50", f.token, MINT_ABI, "mint", [f.addr.b50, 60n * USD]);
    await f.write("b50", f.token, erc20Abi, "approve", [f.treasury, maxUint256]);
    await f.write("b50", f.treasury, treasuryAbi, "deposit", [60n * USD]);
    await expect(rehearse(opts({ b50: scripted(f, "b50"), b30: scripted(f, "b30"), b20: scripted(f, "b20") }))).rejects.toThrow(/b50 .* 60 USD, not 50 USD/);
    const t = await (await fetch(`${opts({} as never).baseUrl}/treasury`)).json();
    expect(t.phase).toBe("Funding");
  }, 120_000);

  test("refuses a treasury that has started", async () => {
    const { f, opts } = await world({ fund: true });
    await expect(rehearse(opts({ b50: scripted(f, "b50"), b30: scripted(f, "b30"), b20: scripted(f, "b20") }))).rejects.toThrow(/not fresh/);
  }, 60_000);

  test("a person who does not vote stops the run at the deadline", async () => {
    const { f, opts } = await world();
    const person = async (t: PersonTask) => {
      if (t.kind === "deposit") {
        await f.write("b20", f.token, MINT_ABI, "mint", [f.addr.b20, 20n * USD]);
        await f.write("b20", f.token, erc20Abi, "approve", [f.treasury, maxUint256]);
        await f.write("b20", f.treasury, treasuryAbi, "deposit", [20n * USD]);
      }
      // A vote task returns without voting: the run must stop at the deadline.
    };
    await expect(
      rehearse(opts({ b50: scripted(f, "b50"), b30: scripted(f, "b30"), b20: { address: f.addr.b20 } }, { waitForPerson: person })),
    ).rejects.toThrow(new RegExp(`vote window closed before ${f.addr.b20}`, "i"));
  }, 120_000);

  test("funds backers from the founder when the token cannot be minted", async () => {
    const { f, opts } = await world();
    await f.write("founder", f.token, MINT_ABI, "mint", [f.addr.founder, 100n * USD]); // test setup only
    const r = await rehearse(opts({ b50: scripted(f, "b50"), b30: scripted(f, "b30"), b20: scripted(f, "b20") }, { canMint: false }));
    for (const c of r.checks) expect(`${c.name}: ${c.ok}`).toBe(`${c.name}: true`);
    const names = r.steps.map((s) => s.step);
    expect(names).toContain("b50 funded by founder");
    expect(names).toContain("b30 funded by founder");
    expect(names).toContain("b20 funded by founder");
    expect(names.some((n) => n.endsWith(" mint"))).toBe(false);
    const left = await f.client.readContract({ address: f.token, abi: erc20Abi, functionName: "balanceOf", args: [f.addr.founder] });
    expect(left).toBe(0n);
  }, 120_000);

  test("stops before any deposit when the founder holds too little", async () => {
    const { f, opts } = await world();
    await f.write("founder", f.token, MINT_ABI, "mint", [f.addr.founder, 99n * USD]);
    await expect(
      rehearse(opts({ b50: scripted(f, "b50"), b30: scripted(f, "b30"), b20: scripted(f, "b20") }, { canMint: false })),
    ).rejects.toThrow("the founder holds 99.00 USD; the rehearsal needs 100.00 USD");
    const total = await f.client.readContract({ address: f.treasury, abi: treasuryAbi, functionName: "totalContributed" });
    expect(total).toBe(0n);
    const b50 = await f.client.readContract({ address: f.token, abi: erc20Abi, functionName: "balanceOf", args: [f.addr.b50] });
    expect(b50).toBe(0n); // nothing was sent
  }, 60_000);

  test("scale 10 deposits 5 / 3 / 2 and invoices 0.5 / 5 / 3", async () => {
    const { f, opts } = await world({ budget: 2n * USD });
    const r = await rehearse(opts({ b50: scripted(f, "b50"), b30: scripted(f, "b30"), b20: scripted(f, "b20") }, { scale: 10 }));
    for (const c of r.checks) expect(`${c.name}: ${c.ok}`).toBe(`${c.name}: true`);
    // From the chain: GET /treasury may answer from its 2-second read cache.
    const total = await f.client.readContract({ address: f.treasury, abi: treasuryAbi, functionName: "totalContributed" });
    expect(total).toBe(10n * USD);
    const names = r.steps.map((s) => s.step);
    expect(names).toContain("0.5 USD paid");
    expect(names).toContain("5 USD paid");
    expect(names).toContain("b30 reject 3 USD");
  }, 120_000);
});
