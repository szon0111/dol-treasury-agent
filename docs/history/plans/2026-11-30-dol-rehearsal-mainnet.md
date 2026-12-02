# Plan 4A: Rehearsal, Mainnet Copy and README Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prove the whole demo on HSK testnet with the HSP stand-in, deploy the identical contract on HSK mainnet and verify it, and write the README, all without HSP access.

**Architecture:** A rehearsal library (`server/scripts/rehearse/run.ts`) drives the SPEC end-to-end steps 1 to 7 against any running Dol server: it funds and deposits for scripted backers, waits for a person for a browser-wallet backer, closes funding and starts, then runs the sample vendor agent and casts the votes through the server's relay. It returns a run record with every transaction hash and a list of checks. The same library is tested on anvil in one process and then run against `https://dol-treasury.fly.dev`. Plan 4B (live HSP) is a separate plan, written when HSP confirms access, because its field names come from the live tool schemas.

**Tech Stack:** Bun 1.3.6, viem 2.58.8, Hono, anvil and Foundry (`forge`, `cast`), React 19 + Vitest for the page fixes.

**Spec:** `docs/SPEC.md` ("End-to-end run on HSP's test network", "Submission checklist", "Pitch and demo"), `docs/superpowers/specs/2026-11-30-spec-gaps-design.md` (B12 one rehearsal per deployment, B13 `checkPayee`, C7 sample vendor agent), `CLAUDE.md`.

## Global Constraints

- No secrets in the repository, ever. Keys go in Fly.io secrets and git-ignored files. The repository becomes public before submission.
- Never print a private key. Read key files only into environment variables.
- Never fabricate a payment status, transaction hash or attribution result. A stand-in payment is labelled "HSP stand-in" wherever it appears.
- Invoice purpose text is untrusted data.
- Demo numbers: budget 20 USD, voting window 180 seconds, notice period 60 seconds, deposits 50 / 30 / 20 USD, invoices 5 USD (automatic), 50 USD (50 and 20 approve), 30 USD (30 and 20 reject).
- Text for the public (README) has no contractions.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Ask the user before: a transaction on HSK mainnet, closing funding on the live testnet treasury, a Fly deploy.

## Review Focus

1. A browser-wallet backer who never acts must not hang the rehearsal forever: a deposit wait ends after 15 minutes, and a vote wait ends when the vote's deadline passes, each with a message that names the wallet. Test: Task 2 `a person who does not vote stops the run at the deadline`.
2. A rerun after a crash during funding must not deposit twice. Test: Task 2 `a backer who already deposited is skipped`.
3. A treasury that is already `Operating` must be refused before any transaction. Test: Task 2 `refuses a treasury that has started`.
4. A scripted backer wallet with no fee token gets a small top-up from the founder before its first transaction. Test: Task 2 `all three backers scripted` (b30 is a new, empty wallet).
5. A run record must never show a payment hash that the server did not report. Test: Task 2 `all three backers scripted` checks that each payment step's hash equals `paymentTxHash` from `GET /invoices/:id`.

## File structure

```
web/src/lib/errors.ts                 + shortError (moved from hooks/useSendTx.ts)
web/src/hooks/useSendTx.ts            re-exports shortError
web/src/components/Wallet.tsx         + shows connect and chain-switch errors
web/src/components/Wallet.test.tsx    new
web/src/pages/TreasuryView.tsx        + Start needs a deposit; deposit field clears after success
web/src/pages/TreasuryPage.tsx        deposit returns the transaction result
server/scripts/rehearse/run.ts        rehearse(), toMarkdown()
server/scripts/rehearse.ts            command line: keys file, environment, writes the run record
server/test/rehearse.test.ts          new
.gitignore                            + server/.rehearsal/
docs/deployments.md                   + rehearsal run, + HSK mainnet
README.md                             new
```

---

### Task 1: Page fixes for the demo path

**Files:**
- Create: `web/src/lib/errors.ts`, `web/src/components/Wallet.test.tsx`
- Modify: `web/src/hooks/useSendTx.ts`, `web/src/components/Wallet.tsx`, `web/src/pages/TreasuryView.tsx`, `web/src/pages/TreasuryPage.tsx`
- Test: `web/src/components/Wallet.test.tsx`, `web/src/pages/TreasuryView.test.tsx`

**Interfaces:**
- Consumes: Plan 3's `TreasuryView`, `TreasuryActions`, `Wallet`, `useSendTx`.
- Produces: `shortError(e: unknown): string` in `src/lib/errors.ts`. `TreasuryActions.deposit(raw: bigint): Promise<boolean> | void`.

- [ ] **Step 1: Write the failing tests**

Create `web/src/components/Wallet.test.tsx`:

```tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({ connectError: null as Error | null, switchError: null as Error | null, chainId: undefined as number | undefined, address: undefined as string | undefined }));

vi.mock("wagmi", () => ({
  useConnection: () => ({ address: state.address, chainId: state.chainId }),
  useConnectors: () => [{ id: "injected", name: "Injected" }],
  useConnect: () => ({ mutate: vi.fn(), error: state.connectError }),
  useDisconnect: () => ({ mutate: vi.fn() }),
  useSwitchChain: () => ({ mutate: vi.fn(), error: state.switchError }),
}));

import { Wallet } from "./Wallet";

describe("Wallet", () => {
  test("shows why the wallet did not connect", () => {
    state.connectError = new Error("User rejected the request.\nVersion: viem@2");
    render(<Wallet />);
    expect(screen.getByRole("alert")).toHaveTextContent("User rejected the request.");
    state.connectError = null;
  });

  test("shows why the chain did not switch", () => {
    state.address = "0x0000000000000000000000000000000000000b20";
    state.chainId = 1;
    state.switchError = new Error("Unrecognized chain ID");
    render(<Wallet />);
    expect(screen.getByRole("button", { name: /Switch to chain/ })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Unrecognized chain ID");
    state.address = undefined;
    state.chainId = undefined;
    state.switchError = null;
  });
});
```

In `web/src/pages/TreasuryView.test.tsx`, before the line `  test("purpose text is shown as text", () => {`, add:

```tsx
  test("Start stays off while nobody has deposited", () => {
    const empty = { ...base, phase: "Closing" as const, closedAt: "2026-12-01T00:00:00.000Z", totalContributed: m("0", "0") };
    render(<TreasuryView t={empty} me={founder} nowMs={Date.parse("2026-12-01T00:01:05Z")} busy={null} error={null} actions={actions()} chainWarning={null} />);
    expect(screen.getByRole("button", { name: "Start operations" })).toBeDisabled();
    expect(screen.getByText(/Nobody has deposited/)).toBeInTheDocument();
  });

  test("the amount field clears after a deposit goes through", async () => {
    const a = actions();
    a.deposit = vi.fn(async () => true);
    render(<TreasuryView t={base} me={backer} nowMs={NOW} busy={null} error={null} actions={a} chainWarning={null} />);
    await userEvent.type(screen.getByLabelText("Amount in USD"), "12.5");
    await userEvent.click(screen.getByRole("button", { name: "Deposit" }));
    expect(screen.getByLabelText("Amount in USD")).toHaveValue("");
  });

```

- [ ] **Step 2: Run the tests to see them fail**

Run: `cd web && bun run test`
Expected: FAIL. `Wallet.test.tsx`: no element with role `alert`. `Start stays off…`: the button is enabled. `the amount field clears…`: the value is `12.5`. The other 41 tests pass.

- [ ] **Step 3: Write the implementation**

Create `web/src/lib/errors.ts`:

```ts
/** The first line of a wallet or RPC error, for the page. */
export function shortError(e: unknown): string {
  const msg = e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message) : String(e);
  return msg.split("\n")[0]!.slice(0, 200);
}
```

In `web/src/hooks/useSendTx.ts`, delete the `shortError` function and its comment, and after the imports add:

```ts
import { shortError } from "../lib/errors";

export { shortError };
```

In `web/src/components/Wallet.tsx`, add `import { shortError } from "../lib/errors";` after the `shortAddr` import. Then replace the whole `if (!c.address) { … }` block and the `if (c.chainId !== CHAIN_ID) { … }` block with:

```tsx
  const err = connect.error ?? switchChain.error;
  const errorText = err ? (
    <span role="alert" className="max-w-40 truncate text-destructive text-xs sm:max-w-56" title={shortError(err)}>
      {shortError(err)}
    </span>
  ) : null;

  if (!c.address) {
    const injected = connectors[0];
    return (
      <div className="flex items-center gap-2">
        {errorText}
        <Button disabled={!injected} onClick={() => injected && connect.mutate({ connector: injected })}>
          <WalletIcon />
          {injected ? "Connect wallet" : "No wallet found"}
        </Button>
      </div>
    );
  }
  if (c.chainId !== CHAIN_ID) {
    return (
      <div className="flex items-center gap-2">
        {errorText}
        <Button className="bg-status-warn text-white hover:bg-status-warn/90" onClick={() => switchChain.mutate({ chainId: CHAIN_ID })}>
          <TriangleAlert />
          Switch to chain {CHAIN_ID}
        </Button>
      </div>
    );
  }
```

In `web/src/pages/TreasuryView.tsx`:

1. Replace `  deposit(raw: bigint): void;` with `  deposit(raw: bigint): Promise<boolean> | void;`.
2. In `Position`, replace `  const canStart = startableAt !== null && nowMs >= startableAt;` with:

```tsx
  // start() reverts with NothingDeposited when no backer has deposited.
  const anyDeposit = BigInt(t.totalContributed.raw) > 0n;
  const canStart = anyDeposit && startableAt !== null && nowMs >= startableAt;
  const noticeOver = startableAt !== null && nowMs >= startableAt;
```

3. Replace `            {canStart ? "Start operations" : \`Start operations in ${countdown(startableAt ?? 0, nowMs)}\`}` with `            {noticeOver ? "Start operations" : \`Start operations in ${countdown(startableAt ?? 0, nowMs)}\`}`.
4. Replace `      {!beforeStart && <p className="text-muted-foreground text-sm">Backers cannot withdraw after the start. Their weights are fixed.</p>}` with:

```tsx
      {me.isFounder && t.phase === "Closing" && !anyDeposit && (
        <p className="text-muted-foreground text-sm">Nobody has deposited, so operations cannot start.</p>
      )}
      {!beforeStart && <p className="text-muted-foreground text-sm">Backers cannot withdraw after the start. Their weights are fixed.</p>}
```

5. In `DepositForm`, change the prop type `onDeposit(raw: bigint): void` to `onDeposit(raw: bigint): Promise<boolean> | void`, and replace `        if (raw !== null) onDeposit(raw);` with:

```tsx
        if (raw === null) return;
        const sent = onDeposit(raw);
        // Clear the field only when the wallet and the chain confirmed the deposit.
        if (sent instanceof Promise) void sent.then((ok) => ok && setText(""));
```

In `web/src/pages/TreasuryPage.tsx`, replace the `deposit: (raw) => { … },` entry with:

```tsx
        deposit: (raw) => {
          const needsApprove = BigInt(me.data!.allowance) < raw;
          return tx
            .run("deposit", [
              ...(needsApprove ? [{ address: t.token, abi: tokenAbi, functionName: "approve", args: [t.treasury, raw] }] : []),
              { address: t.treasury, abi: treasuryAbi, functionName: "deposit", args: [raw] },
            ])
            .then((ok) => {
              after();
              return ok;
            });
        },
```

- [ ] **Step 4: Run the tests to see them pass**

Run: `cd web && bun run test && bun run typecheck`
Expected: 7 files, 45 tests PASS (41 earlier, 2 in `Wallet.test.tsx`, 2 new in `TreasuryView.test.tsx`); `tsc` prints nothing.

- [ ] **Step 5: Commit**

```bash
git add web/src
git commit -m "fix(web): wallet errors shown, Start needs a deposit, deposit field clears

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: The rehearsal library and its tests

**Files:**
- Create: `server/scripts/rehearse/run.ts`, `server/scripts/rehearse.ts`
- Modify: `.gitignore`
- Test: `server/test/rehearse.test.ts`

**Interfaces:**
- Consumes: `runVendor` from `agents/vendor/vendor.ts`; `treasuryAbi` from `server/src/chain/abi.ts`; `PHASES`, `STATES` from `server/src/chain/treasury.ts`; server endpoints `GET /treasury`, `GET /proposals`, `POST /proposals/:id/vote` (returns `{ txHash }`), `GET /invoices/:id` (returns `{ status, paymentTxHash }`), `GET /pay.md`.
- Produces:
  - `type BackerName = "b50" | "b30" | "b20"`; `interface Actor { address: Address; key?: Hex }` (no key: a person with a browser wallet).
  - `type PersonTask = { kind: "deposit"; backer: BackerName; address: Address; amount: string } | { kind: "vote"; backer: BackerName; address: Address; invoiceId: Hex; amount: string; support: boolean }`.
  - `rehearse(o: RehearseOptions): Promise<RunRecord>`; `toMarkdown(r: RunRecord): string`.
  - `interface RunRecord { treasury: Address; chainId: number; startBlock: string; steps: Step[]; checks: Check[] }`, `Step = { step: string; tx?: Hex; invoiceId?: Hex; note?: string }`, `Check = { name: string; ok: boolean; detail: string }`.

- [ ] **Step 1: Write the failing test**

Create `server/test/rehearse.test.ts`:

```ts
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

async function world(o: { fund?: boolean } = {}) {
  fx = await startAnvil({ fund: o.fund ?? false });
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
});
```

- [ ] **Step 2: Run the test to see it fail**

Run: `cd server && PATH="$HOME/.foundry/bin:$PATH" bun test --timeout 120000 test/rehearse.test.ts`
Expected: FAIL: `Cannot find module '../scripts/rehearse/run'`.

- [ ] **Step 3: Write the implementation**

Create `server/scripts/rehearse/run.ts`:

```ts
// SPEC.md "End-to-end run" steps 1 to 7 against a running Dol server.
// Plan 4A: HSK testnet with the HSP stand-in. Every hash in the record comes
// from a receipt or from the server; nothing is made up.
import { createPublicClient, createWalletClient, defineChain, erc20Abi, http, type Abi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { runVendor } from "../../../agents/vendor/vendor";
import { treasuryAbi } from "../../src/chain/abi";
import { PHASES, STATES } from "../../src/chain/treasury";

export const MINT_ABI = [
  {
    type: "function",
    name: "mint",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [],
  },
] as const;

export type BackerName = "b50" | "b30" | "b20";
export const DEPOSITS: Record<BackerName, string> = { b50: "50", b30: "30", b20: "20" };

export interface Actor {
  address: Address;
  /** No key: a person deposits and votes in the browser. */
  key?: Hex;
}

export type PersonTask =
  | { kind: "deposit"; backer: BackerName; address: Address; amount: string }
  | { kind: "vote"; backer: BackerName; address: Address; invoiceId: Hex; amount: string; support: boolean };

export interface RehearseOptions {
  baseUrl: string;
  rpcUrl: string;
  chainId: number;
  founderKey: Hex;
  vendorKey: string;
  vendorPayee: Address;
  backers: Record<BackerName, Actor>;
  /** Called once when a person must act (to show the task). rehearse() then polls the chain until `done()`. */
  waitForPerson?: (task: PersonTask, done: () => Promise<boolean>) => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
  log?: (s: string) => void;
  pollMs?: number;
  /** Wei the founder sends a scripted backer whose balance is below half of it. */
  gasTopUp?: bigint;
}

export interface Step {
  step: string;
  tx?: Hex;
  invoiceId?: Hex;
  note?: string;
}

export interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

export interface RunRecord {
  treasury: Address;
  chainId: number;
  startBlock: string;
  steps: Step[];
  checks: Check[];
}

const DEPOSIT_WAIT_MS = 15 * 60_000;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

export async function rehearse(o: RehearseOptions): Promise<RunRecord> {
  const log = o.log ?? console.log;
  const sleep = o.sleep ?? ((ms: number) => Bun.sleep(ms));
  const chain = defineChain({
    id: o.chainId,
    name: `chain ${o.chainId}`,
    nativeCurrency: { name: "HSK", symbol: "HSK", decimals: 18 },
    rpcUrls: { default: { http: [o.rpcUrl] } },
  });
  const pub = createPublicClient({ chain, transport: http(o.rpcUrl), pollingInterval: 1_000 });
  const t = await getJson<{ treasury: Address; token: Address; decimals: number; noticePeriod: number }>(`${o.baseUrl}/treasury`);
  const unit = 10n ** BigInt(t.decimals);
  const startBlock = await pub.getBlockNumber();
  const record: RunRecord = { treasury: t.treasury, chainId: o.chainId, startBlock: startBlock.toString(), steps: [], checks: [] };

  const read = <T>(functionName: string, args: readonly unknown[] = []) =>
    pub.readContract({ address: t.treasury, abi: treasuryAbi, functionName, args } as never) as Promise<T>;
  const tokenRead = <T>(functionName: string, args: readonly unknown[]) =>
    pub.readContract({ address: t.token, abi: erc20Abi, functionName, args } as never) as Promise<T>;
  const blockTime = async () => (await pub.getBlock()).timestamp;

  const send = async (key: Hex, address: Address, abi: Abi | readonly unknown[], functionName: string, args: readonly unknown[], label: string) => {
    const w = createWalletClient({ account: privateKeyToAccount(key), chain, transport: http(o.rpcUrl) });
    const hash = await w.writeContract({ address, abi, functionName, args } as never);
    const receipt = await pub.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`${label} reverted: ${hash}`);
    record.steps.push({ step: label, tx: hash });
    log(`${label}: ${hash}`);
    return hash;
  };
  const check = (name: string, ok: boolean, detail: string) => {
    record.checks.push({ name, ok, detail });
    log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
  };
  // The chain decides when a person has acted: after the callback returns,
  // keep checking until done() is true or throws (deadline, 15-minute limit).
  const person = async (task: PersonTask, done: () => Promise<boolean>) => {
    if (o.waitForPerson) await o.waitForPerson(task, done);
    else log(`Waiting for you: ${JSON.stringify(task)}`);
    while (!(await done())) await sleep(3_000);
  };

  const gasTopUp = o.gasTopUp ?? 10n ** 16n; // 0.01 HSK
  const ensureGas = async (name: BackerName, address: Address) => {
    if ((await pub.getBalance({ address })) >= gasTopUp / 2n) return;
    const w = createWalletClient({ account: privateKeyToAccount(o.founderKey), chain, transport: http(o.rpcUrl) });
    const hash = await w.sendTransaction({ to: address, value: gasTopUp } as never);
    await pub.waitForTransactionReceipt({ hash });
    record.steps.push({ step: `${name} gas`, tx: hash });
    log(`${name} gas: ${hash}`);
  };

  // Review Focus 3: only a fresh treasury (B12: one rehearsal per deployment).
  let phase = PHASES[Number(await read<number>("phase"))]!;
  if (phase === "Operating") throw new Error(`treasury ${t.treasury} is not fresh: it is already Operating. Deploy a new one (gap B12).`);

  // start() cannot be undone, so prove the vendor key works before any transaction.
  // The server checks the key before the body: a known key with an empty body answers 400 and creates nothing.
  const probe = await fetch(`${o.baseUrl}/invoices`, {
    method: "POST",
    headers: { authorization: `Bearer ${o.vendorKey}`, "content-type": "application/json" },
    body: "{}",
  });
  if (probe.status !== 400) throw new Error(`the server did not accept the vendor key (POST /invoices answered ${probe.status}); no transaction was sent`);

  const lastTx = async (eventName: "Deposited" | "Voted", args: Record<string, unknown>) => {
    const logs = (await pub.getContractEvents({ address: t.treasury, abi: treasuryAbi, eventName, args, fromBlock: startBlock } as never)) as { transactionHash: Hex }[];
    return logs.at(-1)?.transactionHash;
  };

  // SPEC step 2: three backers deposit 50, 30 and 20 USD.
  if (phase === "Funding") {
    for (const name of ["b50", "b30", "b20"] as const) {
      const a = o.backers[name];
      const amount = BigInt(DEPOSITS[name]) * unit;
      const deposited = async () => (await read<bigint>("weightOf", [a.address])) >= amount;
      if (await deposited()) {
        record.steps.push({ step: `${name} deposit`, note: "already deposited" });
        continue;
      }
      if (!a.key) {
        const until = Date.now() + DEPOSIT_WAIT_MS;
        await person({ kind: "deposit", backer: name, address: a.address, amount: DEPOSITS[name] }, async () => {
          if (await deposited()) return true;
          if (Date.now() > until) throw new Error(`no ${DEPOSITS[name]} USD deposit from ${a.address} after 15 minutes`);
          return false;
        });
        record.steps.push({ step: `${name} deposit`, tx: await lastTx("Deposited", { backer: a.address }), note: "done in the browser" });
        continue;
      }
      await ensureGas(name, a.address);
      if ((await tokenRead<bigint>("balanceOf", [a.address])) < amount) await send(a.key, t.token, MINT_ABI, "mint", [a.address, amount], `${name} mint`);
      if ((await tokenRead<bigint>("allowance", [a.address, t.treasury])) < amount) await send(a.key, t.token, erc20Abi, "approve", [t.treasury, amount], `${name} approve`);
      await send(a.key, t.treasury, treasuryAbi, "deposit", [amount], `${name} deposit`);
    }
    // closeFunding cannot be undone: the weights must be exactly 50, 30 and 20 USD of 100 USD.
    const usdOf = (v: bigint) => `${Number(v) / Number(unit)} USD`;
    for (const name of ["b50", "b30", "b20"] as const) {
      const w = await read<bigint>("weightOf", [o.backers[name].address]);
      if (w !== BigInt(DEPOSITS[name]) * unit)
        throw new Error(`${name} (${o.backers[name].address}) has deposited ${usdOf(w)}, not ${DEPOSITS[name]} USD. Funding is still open: withdraw on the treasury page and deposit again.`);
    }
    const total = await read<bigint>("totalContributed");
    if (total !== 100n * unit) throw new Error(`total deposits are ${usdOf(total)}, not 100 USD: another wallet deposited. Funding is still open; that wallet must withdraw, or deploy a new treasury (gap B12).`);
    await send(o.founderKey, t.treasury, treasuryAbi, "closeFunding", [], "closeFunding");
    phase = "Closing";
  }
  if (phase === "Closing") {
    const startable = (await read<bigint>("closedAt")) + BigInt(t.noticePeriod);
    while ((await blockTime()) <= startable) await sleep(5_000);
    await send(o.founderKey, t.treasury, treasuryAbi, "start", [], "start");
  }

  // SPEC steps 3 to 6: the vendor agent sends 5, 50 and 30 USD; backers vote.
  const vote = async (name: BackerName, id: Hex, amount: string, support: boolean) => {
    const a = o.backers[name];
    const label = `${name} ${support ? "approve" : "reject"} ${amount} USD`;
    if (!a.key) {
      await person({ kind: "vote", backer: name, address: a.address, invoiceId: id, amount, support }, async () => {
        if (await read<boolean>("hasVoted", [id, a.address])) return true;
        const p = await read<{ deadline: bigint }>("getPayment", [id]);
        if ((await blockTime()) > p.deadline) throw new Error(`the vote window closed before ${a.address} voted on the ${amount} USD invoice`);
        return false;
      });
      record.steps.push({ step: label, invoiceId: id, tx: await lastTx("Voted", { invoiceId: id, backer: a.address }), note: "done in the browser" });
      return;
    }
    const proposals = await getJson<{ invoiceId: Hex; typedData: { domain: never; types: never; message: { invoiceId: Hex; payee: Address; amount: string; purposeHash: Hex } } }[]>(`${o.baseUrl}/proposals`);
    const p = proposals.find((x) => x.invoiceId === id);
    if (!p) throw new Error(`the ${amount} USD invoice ${id} is not open for a vote`);
    const m = p.typedData.message;
    const signature = await privateKeyToAccount(a.key).signTypedData({
      domain: p.typedData.domain,
      types: p.typedData.types,
      primaryType: "Vote",
      message: { invoiceId: m.invoiceId, payee: m.payee, amount: BigInt(m.amount), purposeHash: m.purposeHash, support },
    } as never);
    const res = await fetch(`${o.baseUrl}/proposals/${id}/vote`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ support, signature }),
    });
    const body = (await res.json()) as { txHash?: Hex; error?: string };
    if (!res.ok || !body.txHash) throw new Error(`${label} refused: ${res.status} ${body.error ?? ""}`);
    record.steps.push({ step: label, invoiceId: id, tx: body.txHash });
    log(`${label}: ${body.txHash}`);
  };

  const vendorBefore = await tokenRead<bigint>("balanceOf", [o.vendorPayee]);
  let budgetAfter5: bigint | null = null;
  let stateAfter50Alone: string | null = null;
  const results = await runVendor({
    baseUrl: o.baseUrl,
    key: o.vendorKey,
    payee: o.vendorPayee,
    amounts: ["5", "50", "30"],
    pollMs: o.pollMs ?? 3_000,
    timeoutMs: 15 * 60_000,
    log,
    onStatus: async (id, status, amount) => {
      if (amount === "5" && status === "paid") budgetAfter5 = await read<bigint>("budgetLeft");
      if (status !== "voting") return;
      if (amount === "50") {
        await vote("b50", id as Hex, amount, true);
        stateAfter50Alone = STATES[Number((await read<{ state: number }>("getPayment", [id])).state)]!;
        await vote("b20", id as Hex, amount, true);
      }
      if (amount === "30") {
        await vote("b30", id as Hex, amount, false);
        await vote("b20", id as Hex, amount, false);
      }
    },
  });

  // The on-chain record of each invoice, from events and from the server.
  const payments: Record<string, { releasedAmount: bigint; state: number }> = {};
  for (const r of results) {
    const id = r.invoiceId as Hex;
    for (const eventName of ["Requested", "Released", "Paid"] as const) {
      const logs = await pub.getContractEvents({ address: t.treasury, abi: treasuryAbi, eventName, args: { invoiceId: id }, fromBlock: startBlock } as never);
      for (const l of logs as { transactionHash: Hex }[]) record.steps.push({ step: `${r.amount} USD ${eventName.toLowerCase()}`, invoiceId: id, tx: l.transactionHash });
    }
    const row = await getJson<{ paymentTxHash: Hex | null }>(`${o.baseUrl}/invoices/${id}`);
    if (row.paymentTxHash) record.steps.push({ step: `${r.amount} USD payment (HSP stand-in)`, invoiceId: id, tx: row.paymentTxHash });
    payments[r.amount] = await read<{ releasedAmount: bigint; state: number }>("getPayment", [id]);
  }

  // SPEC steps 3 to 7.
  const byAmount = Object.fromEntries(results.map((r) => [r.amount, r.status]));
  const released = payments["5"]!.releasedAmount + payments["50"]!.releasedAmount;
  const treasuryBalance = await tokenRead<bigint>("balanceOf", [t.treasury]);
  const vendorDelta = (await tokenRead<bigint>("balanceOf", [o.vendorPayee])) - vendorBefore;
  const usd = (v: bigint | null) => (v === null ? "not read" : `${Number(v) / Number(unit)} USD`);
  check("the 5 USD invoice is paid with no vote", byAmount["5"] === "paid", `status ${byAmount["5"]}`);
  check("budget left is 15 USD after the 5 USD payment", budgetAfter5 === 15n * unit, usd(budgetAfter5));
  check("the 50 USD backer alone does not pass the 50 USD invoice", stateAfter50Alone === "Voting", `state after one vote: ${stateAfter50Alone}`);
  check("the 50 USD invoice is paid after the 50 and 20 USD backers approve", byAmount["50"] === "paid", `status ${byAmount["50"]}`);
  check(
    "the 30 USD invoice is rejected and nothing is released",
    byAmount["30"] === "rejected" && payments["30"]!.releasedAmount === 0n && STATES[payments["30"]!.state] === "Rejected",
    `status ${byAmount["30"]}, released ${usd(payments["30"]!.releasedAmount)}`,
  );
  check("the treasury holds 100 USD less what was released", treasuryBalance === 100n * unit - released, `${usd(treasuryBalance)}, released ${usd(released)}`);
  check("the vendor received what was released", vendorDelta === released, `vendor received ${usd(vendorDelta)}`);
  return record;
}

export function toMarkdown(r: RunRecord): string {
  const lines = [
    `Treasury \`${r.treasury}\` on chain ${r.chainId}, from block ${r.startBlock}.`,
    "",
    "| Step | Transaction | Note |",
    "| --- | --- | --- |",
    ...r.steps.map((s) => `| ${s.step} | ${s.tx ? `\`${s.tx}\`` : "–"} | ${s.note ?? (s.invoiceId ? `invoice \`${s.invoiceId}\`` : "")} |`),
    "",
    "| Check | Result | Detail |",
    "| --- | --- | --- |",
    ...r.checks.map((c) => `| ${c.name} | ${c.ok ? "PASS" : "FAIL"} | ${c.detail} |`),
  ];
  return lines.join("\n");
}
```

Create `server/scripts/rehearse.ts`:

```ts
// Usage (from server/): see Plan 4A Task 3. Keys are read from the environment
// and from server/.rehearsal/keys.json (git-ignored, mode 0600). No key is printed.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Address, Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { rehearse, toMarkdown, type Actor, type PersonTask } from "./rehearse/run";

const DIR = `${import.meta.dir}/../.rehearsal`;
const KEYS = `${DIR}/keys.json`;

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`set ${name}`);
  return v;
}

mkdirSync(DIR, { recursive: true });
if (!existsSync(KEYS)) {
  writeFileSync(KEYS, JSON.stringify({ b50: generatePrivateKey(), b30: generatePrivateKey(), b20: generatePrivateKey(), vendor: generatePrivateKey() }));
  chmodSync(KEYS, 0o600);
}
const keys = JSON.parse(readFileSync(KEYS, "utf8")) as Record<"b50" | "b30" | "b20" | "vendor", Hex>;
const actor = (k: Hex): Actor => ({ address: privateKeyToAccount(k).address, key: k });
const b20Wallet = process.env.B20_WALLET as Address | undefined;

const baseUrl = need("BASE_URL").replace(/\/$/, "");
const say = (task: PersonTask) =>
  task.kind === "deposit"
    ? `ACTION: in the wallet ${task.address}, open ${baseUrl}/ , click "Get 100 test USD", then deposit ${task.amount} USD.`
    : `ACTION: in the wallet ${task.address}, open ${baseUrl}/vote and click "${task.support ? "Approve" : "Reject"}" on the ${task.amount} USD payment. The vote closes about 3 minutes after the invoice.`;

const record = await rehearse({
  baseUrl,
  rpcUrl: need("RPC_URL"),
  chainId: Number(need("CHAIN_ID")),
  founderKey: need("FOUNDER_KEY") as Hex,
  vendorKey: need("VENDOR_KEY"),
  vendorPayee: privateKeyToAccount(keys.vendor).address,
  backers: { b50: actor(keys.b50), b30: actor(keys.b30), b20: b20Wallet ? { address: b20Wallet } : actor(keys.b20) },
  waitForPerson: async (task) => console.log(say(task)),
});
const file = `${DIR}/run-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
writeFileSync(file, JSON.stringify(record, null, 2));
console.log(`\nRun record: ${file}\n`);
console.log(toMarkdown(record));
process.exit(record.checks.every((c) => c.ok) ? 0 : 1);
```

In `.gitignore`, after the line `.superpowers/`, add:

```
server/.rehearsal/
```

- [ ] **Step 4: Run the tests to see them pass**

Run: `cd server && PATH="$HOME/.foundry/bin:$PATH" bun test --timeout 120000 test/rehearse.test.ts && bun run typecheck`
Expected: 7 PASS; `tsc` prints nothing.

Then: `cd server && PATH="$HOME/.foundry/bin:$PATH" bun run test`
Expected: 125 tests PASS (118 earlier, 7 new).

- [ ] **Step 5: Commit**

```bash
git add .gitignore server/scripts/rehearse.ts server/scripts/rehearse/run.ts server/test/rehearse.test.ts
git commit -m "feat(server): rehearsal of the end-to-end demo against a running server

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Run the rehearsal on HSK testnet

This task sends transactions on HSK testnet and closes funding on the live testnet treasury `0x04bbA5D893383F899F29b946Db2A34c7Ea8D2e7f`. Nobody can undo that, and the treasury cannot be used for a second rehearsal (gap B12). That is acceptable: the video runs on the payment-network deployment in Plan 4B. **Ask the user before Step 3.**

**Files:**
- Modify: `docs/deployments.md`

**Interfaces:**
- Consumes: Task 1 (deployed pages), Task 2 (`server/scripts/rehearse.ts`).
- Produces: a run record in `server/.rehearsal/run-*.json` (git-ignored) and its Markdown in `docs/deployments.md`; Task 5 reads the hashes from there.

- [ ] **Step 1: Deploy Task 1's page fixes**

Ask the user, then run: `fly deploy -a dol-treasury --ha=false --remote-only`
Expected: one machine updated, `success`. Then `curl -s https://dol-treasury.fly.dev/treasury | head -c 120` shows `"phase":"Funding"`.

- [ ] **Step 2: Check the prerequisites**

```bash
export PATH="$HOME/.foundry/bin:$PATH"
cast balance 0x04483A4B9144c17985c52a27091ec3e07172c33c --rpc-url https://testnet.hsk.xyz --ether
cast balance 0x04B2c5B7182d2875417F7be243e72c6B3B32b796 --rpc-url https://testnet.hsk.xyz --ether
cast balance 0xff104563ae106D6180e99aBbc456d7711030A46A --rpc-url https://testnet.hsk.xyz --ether
curl -s https://dol-treasury.fly.dev/treasury | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['phase'], d['totalContributed'])"
```

Expected: the founder has at least 0.05 HSK (three top-ups of 0.01 HSK plus fees); the agent and the relayer each have at least 0.01 HSK; the treasury is `Funding` with `totalContributed` 0. If a balance is short, stop and ask the user to send faucet HSK to that address.

Ask the user whether they want to be the 20 USD backer with their browser wallet. That is the recommended choice: it is the first real-wallet deposit and vote (Plan 3 ruling I3). If yes, record their wallet address as `B20_WALLET`, and tell them: the wallet needs a little testnet HSK, and each vote must be made within about 3 minutes of its invoice.

- [ ] **Step 3: Run the rehearsal**

Caution: this closes funding on the live testnet treasury. Ask the user first. Then run, from `server/`, without printing any key:

```bash
cd server
export PATH="$HOME/.foundry/bin:$PATH"
set -o pipefail
FOUNDER_KEY=$(grep '^DEPLOYER_KEY=' ../contracts/.env | cut -d= -f2-) \
VENDOR_KEY=$(grep '^VENDOR_API_KEYS=' .env.production | cut -d= -f2- | cut -d, -f1) \
BASE_URL=https://dol-treasury.fly.dev RPC_URL=https://testnet.hsk.xyz CHAIN_ID=133 \
B20_WALLET=<the user's address, or leave this line out> \
bun scripts/rehearse.ts 2>&1 | tee ../.superpowers/rehearsal.log
```

Expected: the steps print with hashes; the user is asked to act three times when `B20_WALLET` is set; all 7 checks print `PASS`; the exit code is 0. Expected time: about 10 minutes, plus the user's actions. While it runs, watch `https://dol-treasury.fly.dev/` and `/vote`: the balance, the budget, the payment rows and the vote card must change as the steps run.

If a check prints `FAIL` or the run throws: stop. Keep the run record. Use superpowers:systematic-debugging. Every fix gets a failing test first, in the package that owns the code. A rerun needs a fresh treasury (gap B12). Ask the user, then do these steps in this order (the server refuses to boot while the agent's allowance to the treasury is 0, so the allowance comes before the Fly secret):

1. `cd contracts && set -a && source .env && set +a && forge script script/Deploy.s.sol --rpc-url hsk_testnet --broadcast --private-key "$DEPLOYER_KEY"`. Note the new `DolTreasury` and `MockUSD` addresses.
2. `cd ../server && set -a && source .env.production && set +a && TREASURY_ADDRESS=<new DolTreasury> RPC_URL=https://testnet.hsk.xyz CHAIN_ID=133 HSP_MODE=standin MERCHANT_NAME=onchaintom PUBLIC_URL=https://dol-treasury.fly.dev bun scripts/setup-agent.ts`. Expected: `agent … approved treasury <new address>: 0x…`.
3. `fly secrets set TREASURY_ADDRESS=<new DolTreasury> -a dol-treasury`. Expected: the machine restarts, and `/treasury` shows the new address and `Funding`.
4. In `server/.env.production`, replace the `TREASURY_ADDRESS` value.
5. Invoice rows have no treasury column, so the first run's rows would show under the new treasury. Delete them with the Neon tool (`run_sql` on project `purple-night-35008264`: `DELETE FROM hsp_events; DELETE FROM invoices;`) after the user confirms. This is test data only.
6. Update the testnet rows in `docs/deployments.md`.

- [ ] **Step 4: Record the run**

Append to `docs/deployments.md`:

```markdown
## Rehearsal on HSK testnet with the HSP stand-in, <date in KST>

The SPEC end-to-end steps 1 to 7, run by `server/scripts/rehearse.ts` against `https://dol-treasury.fly.dev`. HSP was not used: the stand-in pays with a real token transfer from the agent wallet. The 20 USD backer was <"a browser wallet" or "scripted">.

<the Markdown that the script printed after "Run record:">
```

Expected: the section contains 7 `PASS` rows, and no private key. Every 66-character value in it must be a transaction hash (in a `Transaction` cell) or an invoice ID (in the `Note` cell); compare each against the run record JSON.

- [ ] **Step 5: Commit**

```bash
git add docs/deployments.md
git commit -m "docs: rehearsal run on HSK testnet with the HSP stand-in

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Deploy and verify on HSK mainnet

This task spends real HSK on HSK mainnet (chain 177). Nobody can undo a mainnet deployment. **Ask the user before Step 4.**

Facts checked on 2026-11-30 at about 22:40 KST:
- The base fee on HSK mainnet was 500 gwei. The testnet deployment of `DolTreasury` used 2,014,452 gas, so the mainnet deployment costs about 1.01 HSK, but forge requires the wallet to hold about 2.62 HSK before it sends. The HSK price in USD was not checked.
- The explorer API for HSK mainnet answers at `https://hsk.blockscout.com/api` (`https://explorer.hsk.xyz/api` redirects to `https://hashkey.blockscout.com/api`, which answers the same).
- The token with the most holders named Tether USD is `0xF1B50eD67A9e2CC94Ad3c477779E2d4cBfFf9029`: 6 decimals, 5,195 holders. Other tokens named USDT or USDC have 3 to 69 holders. This is a candidate, not a confirmed address.

**Files:**
- Modify: `docs/deployments.md`

**Interfaces:**
- Produces: the mainnet `DolTreasury` address and its deployment transaction in `docs/deployments.md`; Task 5 reads them.

- [ ] **Step 1: Confirm the token with the user**

Ask the user to confirm the stablecoin address against HashKey Chain's official documentation, and show them the candidate above. Do not deploy with an address that the user did not confirm. Then check it:

```bash
export PATH="$HOME/.foundry/bin:$PATH"
TOKEN=<confirmed address>
cast call $TOKEN "symbol()(string)" --rpc-url https://mainnet.hsk.xyz
cast call $TOKEN "decimals()(uint8)" --rpc-url https://mainnet.hsk.xyz
```

Expected: the symbol the user confirmed, and `6`. If the decimals are not 6, stop: `MONTHLY_BUDGET=20000000` assumes 6.

- [ ] **Step 2: Simulate the deployment**

```bash
cd contracts
set -a; source .env; set +a
TOKEN=<confirmed address> forge script script/Deploy.s.sol --rpc-url hsk_mainnet --private-key "$DEPLOYER_KEY"
```

Expected: the simulation succeeds; it logs `TREASURY_ADDRESS` and no `MockUSD` deployment; it prints `Estimated total gas used for script` (about 2,618,787 in the review on 2026-11-30) and `Estimated amount required` (about 2.62 HSK at a 500 gwei base fee: forge sets the gas limit to 1.3 times the estimate and the max fee to 2 times the base fee). The settings are checked on-chain in Step 6.

- [ ] **Step 3: Check the deployer's mainnet balance**

Run: `cast balance 0x04483A4B9144c17985c52a27091ec3e07172c33c --rpc-url https://mainnet.hsk.xyz --ether`
Expected: at least the `Estimated amount required` from Step 2 plus 5% (about 2.75 HSK at 500 gwei). About 1.01 HSK is spent; the rest stays in the wallet. On 2026-11-30 the balance was 0 HSK. If it is short, tell the user the exact figure; the user sends HSK to `0x04483A4B9144c17985c52a27091ec3e07172c33c` from their own wallet.

- [ ] **Step 4: Deploy**

Caution: this spends about 1.01 HSK of real money and cannot be undone, and the wallet must hold about 2.62 HSK for the transaction to be accepted. Ask the user, stating the gas estimate and the amount required from Step 2 and the current base fee. Then:

```bash
TOKEN=<confirmed address> forge script script/Deploy.s.sol --rpc-url hsk_mainnet --broadcast --private-key "$DEPLOYER_KEY"
```

Expected: one transaction, mined, and the `DolTreasury` address in the output and in `broadcast/Deploy.s.sol/177/run-latest.json`.

- [ ] **Step 5: Verify the source**

```bash
ARGS=$(cast abi-encode "constructor(address,address,address,uint256,uint256,uint256,uint256,bool)" <TOKEN> 0x04483A4B9144c17985c52a27091ec3e07172c33c 0x04B2c5B7182d2875417F7be243e72c6B3B32b796 20000000 180 500 60 false)
forge verify-contract <DolTreasury address> src/DolTreasury.sol:DolTreasury --chain 177 --verifier blockscout --verifier-url https://hsk.blockscout.com/api/ --constructor-args $ARGS --watch
```

Expected: `Contract successfully verified`. Then `curl -s "https://hsk.blockscout.com/api/v2/smart-contracts/<address>" | python3 -c "import json,sys; print(json.load(sys.stdin).get('is_verified'))"` prints `True`.

- [ ] **Step 6: Check the deployed settings**

```bash
for f in "phase()(uint8)" "monthlyBudget()(uint256)" "votingWindow()(uint256)" "noticePeriod()(uint256)" "checkPayee()(bool)" "founder()(address)" "agent()(address)" "token()(address)"; do echo "$f $(cast call <address> "$f" --rpc-url https://mainnet.hsk.xyz)"; done
```

Expected: `0` (Funding), `20000000`, `180`, `60`, `false`, the founder, the agent and the token above. (These getter names are in `server/src/chain/abi.ts`, checked on 2026-11-30.)

- [ ] **Step 7: Record and commit**

Append to `docs/deployments.md` a section `## HSK mainnet (chain ID 177), <date>` with the same two tables as the testnet section (one contract row: `DolTreasury`, its address, its deployment transaction, its block; the settings table with the token row added), and the line: "Identical copy of the testnet contract. It holds no funds: HSP pays on its test network (SPEC, questions a judge will ask). Verified on https://hsk.blockscout.com/address/<address>."

```bash
git add docs/deployments.md
git commit -m "docs: DolTreasury on HSK mainnet, verified

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: README draft

**Files:**
- Create: `README.md`

**Interfaces:**
- Consumes: the rehearsal hashes (Task 3) and the mainnet address (Task 4) from `docs/deployments.md`.

- [ ] **Step 1: Write `README.md`**

Use this text. Fill each `<…>` from `docs/deployments.md` as the table under it says; do not invent a value. If Task 4 is not done yet, write "Not deployed yet." in the mainnet row.

````markdown
# Dol treasury agent

Dol lets a founder's agent pay the bills from backers' money: routine costs go out at once, and large ones wait for the people who funded it.

Entry for the HSK Chain Horizon Hackathon, Seoul. Track: Agent Payments and A2A Settlement (HSP).

## How it maps to the track brief

| The brief asks for | In Dol | Rehearsal transaction (HSK testnet, HSP stand-in) | Live HSP transaction |
| --- | --- | --- | --- |
| The receiving agent's payment terms | The vendor agent's invoice: payee, amount, purpose | `<50 USD requested>` | Pending HSP access |
| The Payment Agent creates a Payment Mandate | The treasury agent builds the HSP order and mandate from the on-chain record of that invoice | `<b20 approve 50 USD>` (the deciding vote) | Pending HSP access |
| Wallet signature | The agent wallet signs, and can only do so after the contract releases the money | `<50 USD released>` | Pending HSP access |
| HSP's Gateway verifies and executes on-chain | The Gateway pays the vendor; the contract records the transaction | `<50 USD payment (HSP stand-in)>`, recorded in `<50 USD paid>` | Pending HSP access |

The rehearsal column is from a run with a local stand-in for HSP: the agent wallet pays the vendor with a real token transfer, but HSP's Gateway is not involved. The live column is filled after the run on HSP's test network.

## How it works

1. Backers deposit into the `DolTreasury` contract while funding is open. The founder closes funding; after a notice period, during which every backer can withdraw, the founder starts operations. From then on each backer's vote weight is fixed.
2. A vendor agent reads `/pay.md` and sends an invoice. The server records it in the contract.
3. An invoice inside the monthly budget is approved at once. A larger one waits for a vote: it passes when yes weight exceeds half of all deposits, and fails when no weight reaches half or at the deadline.
4. For an approved invoice, the server creates the HSP order, the contract releases the amount to the agent wallet, the agent wallet signs HSP's payment, and the server records the settlement in the contract. If the payment fails, the agent returns the money to the contract.

## Known limits

- **Between release and payment, the agent wallet holds one payment.** The contract releases one payment at a time to the agent wallet, which then signs HSP's payment. Removing this step needs HSP to accept a contract as the payer.
- **The settlement check is limited.** With `checkPayee` on, the contract refuses to record a settlement unless the payee's balance rose by the invoice amount after the release. It does not prove that this particular transfer paid it. `checkPayee` is off on the testnet deployments.
- **Backers cannot withdraw after the start.** They can withdraw their full deposit until the founder starts operations. After that, their weights and the budget are fixed.
- **Inside the budget, the agent chooses the payee.** Backers trust the monthly budget, whose size they see before funding closes.
- **HSP paid on:** not yet. All payments so far used the stand-in on HSK testnet.

## Contracts

| Network | Contract | Address |
| --- | --- | --- |
| HSK testnet (133) | `DolTreasury` (rehearsal) | `0x04bbA5D893383F899F29b946Db2A34c7Ea8D2e7f` |
| HSK testnet (133) | `MockUSD` (test only) | `0x76305ea38D7527F631F0eC42A2c96f6834876D90` |
| HSK mainnet (177) | `DolTreasury`, verified, holds no funds | `<mainnet address>` |
| HSP payment network | `DolTreasury` | Pending HSP access |

All transaction hashes are in [docs/deployments.md](docs/deployments.md).

## Run it

- Contracts: `git submodule update --init`, then `cd contracts && forge test`.
- Server: `cd server && bun install && bun run test`. The tests start a local anvil chain.
- Pages: `cd web && bun install && bun run dev`, with the server on port 8080.
- Demo rehearsal: `server/scripts/rehearse.ts`; see `docs/superpowers/plans/2026-11-30-dol-rehearsal-mainnet.md`, Task 3.

The live server is https://dol-treasury.fly.dev/. It runs with the HSP stand-in until HSP access is confirmed, and the treasury page says so in a banner.

## Safety

- Invoice purpose text is shown as plain text and never acted on.
- The server never signs an HSP payment unless the contract has released the money for that invoice.
- No key is in this repository.

## Roadmap

- The contract as the payer, so no agent wallet holds money between release and payment.
- Backer withdrawals after the start, and a wind-down vote.
- Milestone releases.
- Live fundraising.
````

| Placeholder | Where it comes from |
| --- | --- |
| `<50 USD requested>` | The `Transaction` cell of the row `50 USD requested` in the rehearsal section of `docs/deployments.md` |
| `<b20 approve 50 USD>` | The row `b20 approve 50 USD`. If that row has no transaction (note "done in the browser"), use the row `b50 approve 50 USD` and write "(first vote)" instead of "(the deciding vote)" |
| `<50 USD released>` | The row `50 USD released` |
| `<50 USD payment (HSP stand-in)>` | The row `50 USD payment (HSP stand-in)` |
| `<50 USD paid>` | The row `50 USD paid` |
| `<mainnet address>` | The `DolTreasury` row of the HSK mainnet section |

- [ ] **Step 2: Check the README**

```bash
grep -c "Pending HSP access" README.md
grep -n "<" README.md | grep -v "<https\|^.*\`<" || true
grep -nE "\b(can't|don't|isn't|won't|doesn't|it's)\b" README.md || true
```

Expected: the first prints `5` or more; the second prints nothing (no unfilled placeholder); the third prints nothing (no contractions). Read each filled hash against `docs/deployments.md` once more.

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs: README draft with the track table, limits and contracts

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## After this plan: Plan 4B (written when HSP confirms access)

Plan 4B is a separate plan because its code depends on the live tool schemas. It will cover, in order:

1. Read the eight live tool schemas and fix the field names in `server/src/hsp/live.ts` and `types.ts`.
2. The recipient check in `checkTypedData` (deferred from Plan 2).
3. `get_chain_config`: the payment network, its token and its decimals.
4. Deploy `DolTreasury` on the payment network, verify it, and point the Fly app at it (`HSP_MODE=live`, `CHAIN_ID`, `RPC_URL`, `[build.args]` in `fly.toml`).
5. One smoke payment; then decide `checkPayee` (gap B13) and redeploy if it changes.
6. The final run with `server/scripts/rehearse.ts` on the payment network, `query_payment` `attribution_verified: true` for both payments, the README's live column, and the video.
