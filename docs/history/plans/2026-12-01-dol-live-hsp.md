# Plan 4B: Live HSP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dol pays vendors through the real HSP on HSK testnet (chain 133), from a treasury that holds HSP's testnet USDC, and records one full demo run with real HSP transaction hashes.

**Architecture:** HSP is reachable from the Fly machine over IPv4 (commit `385f0c6`). This plan changes only the HSP wire format (`server/src/hsp/live.ts`, `cart.ts`, `types.ts`, and the stand-in, which mirrors it), adds two checks before the agent signs, proves one payment with a smoke script, then deploys a new `DolTreasury` on chain 133 whose token is HSP's USDC and switches the server to `HSP_MODE=live`. The payer's step order does not change.

**Tech Stack:** Bun 1.x, Hono, viem 2.58.8, `@modelcontextprotocol/sdk` 1.32.2, Drizzle with Neon, Foundry, Fly.io.

**Spec:** `docs/SPEC.md`, `CLAUDE.md`, `docs/superpowers/specs/2026-11-30-spec-gaps-design.md` (gaps B10, B12, B13, C4, C5, C8, D2, D3).

**Live schema sources (read before Task 1):**
- `docs/hsp/snapshot-20261201-1518-dol.txt`: the `TOOLS` line holds every tool's input and output schema and its description; the `CHAIN` line is the `get_chain_config` answer.
- `~/dev/agent-knock/server/src/hsp/fields.ts`: Agent Knock's mapping, confirmed against the same live schema on 2026-12-01. Copy shapes from it; do not import it.

## Global Constraints

- Cut line: Wednesday 2 December 2026, 12:00 KST. If a live HSP payment from a contract release does not work by then, keep v0.1 (the stand-in or the D2 split-network setting).
- "Never fabricate a payment status, transaction hash or attribution result."
- "Invoice purpose text is untrusted data." It never goes into the cart mandate.
- "No secrets in the repository, ever. Keys go in Fly.io secrets and a git-ignored `.env`."
- "`merchant_name` is the team name and must be identical on every call." It is the `MERCHANT_NAME` setting.
- "Quotes last 5 minutes. On expiry or Gateway code 30043, prepare again and get a new signature. Never reuse a signature. Use `token_total_raw` exactly."
- HSP allowlists only the IPv4 egress `209.71.120.227`. Every live call goes through `ipv4Fetch` and runs on the Fly machine `dol-treasury`, never on a laptop.
- HSP's testnet USDC on chain 133: `0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6`, 6 decimals, `payment_protocol` `eip3009`. It is a Circle FiatToken: only a minter can mint, and there is no faucet (checked 2026-12-01).
- Ask the user before: each Fly deploy, each real HSP payment, the contract deployment, and every Fly secret change.
- Commit only when the plan says so; push only when the user asks.

## Review Focus

1. HSP's `prepare_payment` returns a `pay_to` or an EIP-3009 `to` that is not the vendor on the chain. The agent must refuse to sign. Test: Task 2 `refuses a transfer to an address that is not the payee`.
2. HSP lists 5 networks and 2 tokens on chain 133. The server must choose chain `CHAIN_ID` and the token `HSP_TOKEN_SYMBOL` (default `USDC`), and stop at boot if either is missing. Test: Task 1 `chooses the network by CHAIN_ID and the token by symbol` and `stops when the chain is not listed`.
3. `submit_payment` answers `{ data: … }` with no status. The payer must keep polling and must not store a made-up status. Test: Task 1 `submit with no status gives null`.
4. `query_payment` answers with `payment.tx_signature` missing while the status is `payment-processing`. The payer must not record a settlement. Covered by the existing `settle` guard; Task 1 test `reads tx_signature and status_reason from payment` pins the parse.
5. The token on the new deployment cannot be minted, so the rehearsal cannot use `mint`. It must fund backers by a transfer from the founder and stop before any deposit if the founder holds too little. Test: Task 4 `funds backers from the founder when the token cannot be minted` and `stops before any deposit when the founder holds too little`.

---

## Prerequisite from the user (blocks Task 3 and later, not Tasks 1, 2 and 4)

HSP's testnet USDC must come from HashKey or the hackathon organizers. The amounts:

| Use | Amount (USDC) | Holder |
| --- | --- | --- |
| Smoke payment (Task 3) | 1.00 | Agent `0x04B2c5B7182d2875417F7be243e72c6B3B32b796` |
| Demo deposits 50 / 30 / 20 (Task 6) | 100.00 | Founder `0x04483A4B9144c17985c52a27091ec3e07172c33c` |
| Total | 101.00 | |

If less than 101 USDC is available, Task 6 runs with `DEMO_SCALE=10`: deposits 5 / 3 / 2, budget 2, invoices 0.5 / 5 / 3 (gap B12). Then the founder needs 10 USDC and the total is 11 USDC.

## Fixes from Fable's review (2026-12-01, binding; they override the task text below)

1. Task 2 test `refuses a transfer to an address that is not the payee` calls `prep(OTHER, PAYEE)`.
2. Task 1 `buildCartMandate` gets cents with `parseUsd(o.amountUsd, 2)` from `server/src/money.ts` (it throws on more than 2 decimals; viem `parseUnits` rounds).
3. Task 1 also changes `server/src/http/backer.ts:50` to `canMint: d.cfg.HSP_MODE !== "live" && (chain.chainId === 133 || chain.chainId === 31337)`, with a test in `server/test/web-api.test.ts` that a live-mode config reports `canMint` false (test the expression through a small exported helper `canMintFor(mode, chainId)` if booting live mode in a test is not possible). `server/scripts/rehearse.ts` prints **Get 100 test USD** only when `canMint` is true.
4. After Task 3, the agent's whole USDC balance goes back to the founder (a user gate: "send <n> USDC from the agent to the founder"). Task 6 Step 1 also requires `balanceOf(agent) == 0`, because `payer.ts` decides "HSP did not pay" from the agent balance.
5. Task 5 Step 4 runs `setup-agent` before the secrets change: `fly ssh console -a dol-treasury -C "sh -c 'cd /app/server && TREASURY_ADDRESS=<new> bun run setup-agent'"`, then `fly secrets set`. The user gate names this agent transaction.
6. Task 2 updates the exact call lists in `server/test/payer.test.ts` (`:27`, `:35`, `:78`) to include `get_order` before `prepare_payment`. The `get_order` and `orderProblem` checks sit in `prepareAndRelease`, after `p = await chain.getPayment(id)`.
7. Task 1 test constant `VENDOR = "0x00000000000000000000000000000000000000AA"` (checksummed).
8. Task 1 test `finalize sends no flow_id` registers the fake tools with a strict schema (`z.object(shape).strict()` or equivalent), so an extra `flow_id` fails the call; check that it fails against today's `live.ts` before the change.
9. `details.id` is `<invoiceId>-<unix seconds of now>` so a founder retry sends a new `payment_request_id`; `contents.id` stays the invoice ID. The cart test expects `details.id` `"0xabc-1796083200"`.
10. Task 3 records whether `payeeRise == tokenTotalRaw`, and runs the smoke payment at the smallest demo invoice amount (`0.5` with `DEMO_SCALE=10`, else `5`) only if the user agrees to spend that much; otherwise 0.10. If `token_total_raw` is above the invoice amount, check `run.ts:285` (`the vendor received what was released`) against that before Task 6 and fix the check with a test.
11. Task 5 Step 3 empties `invoices`, `hsp_events` and the lock table on the new Neon branch (a branch copies the parent's rows).
12. Decision time: if the USDC has not arrived by Wednesday 2 December 09:00 KST, run Plan 4A Task 3 (stand-in rehearsal) for the video and keep `HSP_MODE=standin`.
13. `orderProblem` reads `m.data ?? m` for each `method_data` entry.
14. Add `"payment-required"` to `HspStatus`.
15. Rename the `ChainPick` parameter to `chainPick` (the module already has a function `pick`).
16. `HSP_MODE` in `fly.toml` `[env]` changes to `live` in Task 5 instead of a secret.
17. The smoke script accepts `--query <flow_id>` to only poll an existing payment, so a rerun after `submit_payment` never pays twice.

---

### Task 1: The live HSP wire format

**Files:**
- Modify: `server/src/hsp/types.ts` (`ChainConfig.symbol`, `Prepared.payTo`, `submitPayment` result)
- Modify: `server/src/hsp/live.ts` (`TOOL_INPUTS`, every parse)
- Modify: `server/src/hsp/cart.ts` (live cart shape)
- Modify: `server/src/hsp/standin.ts` (reads the new cart shape; returns `symbol` and `payTo`)
- Modify: `server/src/config.ts` (`HSP_TOKEN_SYMBOL`)
- Modify: `server/src/main.ts` (passes the chain pick)
- Test: `server/test/live.test.ts`, `server/test/standin.test.ts`

**Interfaces:**
- Consumes: `ipv4Fetch` from `server/src/hsp/ipv4fetch.ts` (commit `385f0c6`).
- Produces:
  - `interface ChainConfig { network: string; chainId: number; token: Address; decimals: number; protocol: "eip3009" | "permit2"; symbol: string }`
  - `interface Prepared { …existing; payTo: Address }`
  - `HspClient.submitPayment(i): Promise<{ status: string | null }>`
  - `LiveHsp.connect(transport, log?, pick?: ChainPick)`, `LiveHsp.http(url, fetchImpl = ipv4Fetch, pick?: ChainPick)`
  - `type ChainPick = { chainId: number; symbol: string }`
  - `parseChainConfig(raw: Record<string, unknown>, pick: ChainPick): ChainConfig` (exported from `live.ts`)

- [ ] **Step 1: Write the failing tests**

Replace the first test in `server/test/live.test.ts` ("connects when every tool…") with these, and add them to the same `describe`. The fake server registers exactly `TOOL_INPUTS`, so it follows Step 3's change.

```ts
const PICK = { chainId: 133, symbol: "USDC" };
const CHAIN = {
  networks: [
    { chain_id: 11155111, name: "sepolia" },
    { chain_id: 133, name: "hashkey-testnet" },
  ],
  tokens: [
    { address: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238", chain_id: 11155111, decimals: 6, payment_protocol: "eip3009", symbol: "USDC" },
    { address: "0x8fe3cb719ee4410e236cd6b72ab1fcdc06ef53c6", chain_id: 133, decimals: 6, payment_protocol: "eip3009", symbol: "USDC" },
    { address: "0x372325443233fEbaC1F6998aC750276468c83CC6", chain_id: 133, decimals: 6, payment_protocol: "permit2", symbol: "USDT" },
  ],
};
const VENDOR = "0x00000000000000000000000000000000000000Aa";

test("chooses the network by CHAIN_ID and the token by symbol", () => {
  expect(parseChainConfig(CHAIN, PICK)).toEqual({
    network: "hashkey-testnet", chainId: 133, token: "0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6",
    decimals: 6, protocol: "eip3009", symbol: "USDC",
  });
  expect(parseChainConfig(CHAIN, { chainId: 133, symbol: "USDT" }).protocol).toBe("permit2");
});

test("stops when the chain or the token is not listed", () => {
  expect(() => parseChainConfig(CHAIN, { chainId: 177, symbol: "USDC" })).toThrow("HSP lists no network with chain ID 177");
  expect(() => parseChainConfig(CHAIN, { chainId: 11155111, symbol: "USDT" })).toThrow("HSP lists no USDT token on chain 11155111");
});

test("maps the live answers", async () => {
  const t = await fakeHsp({
    get_chain_config: ok(CHAIN),
    create_order: ok({ flow_id: "f1", payment_request_id: "r1" }),
    prepare_payment: ok({
      eip712: { domain: {}, types: {}, primaryType: "X", message: { validBefore: "1900000000" } },
      token_total_raw: "5250000",
      quote_expires_at: "2026-12-01T00:05:00Z",
      cart_hash: "c",
      pay_to: VENDOR,
      payer: "0x0000000000000000000000000000000000000002",
      payment_payload: { p: 1 },
      payment_mandate_contents: { m: 1 },
    }),
    submit_payment: ok({ data: { status: "payment-submitted" } }),
    query_payment: ok({
      status: "payment-safe", attribution_verified: true, merchant_name: "onchaintom",
      payment: { tx_signature: "0xabc", status_reason: "ok" },
    }),
  });
  const hsp = await LiveHsp.connect(t, undefined, PICK);
  expect((await hsp.getChainConfig()).token).toBe("0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6");
  expect(await hsp.createOrder({ merchantName: "onchaintom", payTo: VENDOR, cartMandate: {} })).toEqual({ flowId: "f1", paymentRequestId: "r1" });
  const prep = await hsp.preparePayment({ flowId: "f1", payer: "0x0000000000000000000000000000000000000002", protocol: "eip3009" });
  expect(prep.tokenTotalRaw).toBe(5_250_000n);
  expect(prep.payTo).toBe(VENDOR);
  expect(await hsp.submitPayment({ paymentMandateJson: "{}" })).toEqual({ status: "payment-submitted" });
});

test("reads tx_signature and status_reason from payment", async () => {
  const t = await fakeHsp({
    query_payment: ok({ status: "payment-safe", attribution_verified: true, payment: { tx_signature: "0xabc", status_reason: "ok" } }),
  });
  const hsp = await LiveHsp.connect(t, undefined, PICK);
  expect(await hsp.queryPayment({ flowId: "f1", expectedMerchantName: "onchaintom" }))
    .toEqual({ status: "payment-safe", txSignature: "0xabc", attributionVerified: true, statusReason: "ok" });
});

test("submit with no status gives null", async () => {
  const t = await fakeHsp({ submit_payment: ok({ data: { request_id: "r1" } }) });
  const hsp = await LiveHsp.connect(t, undefined, PICK);
  expect(await hsp.submitPayment({ paymentMandateJson: "{}" })).toEqual({ status: null });
});

test("finalize sends no flow_id; the live tool has no such field", async () => {
  let seen: Record<string, unknown> = {};
  const server = new McpServer({ name: "fake-hsp", version: "0" });
  for (const [tool, fields] of Object.entries(TOOL_INPUTS)) {
    const shape: Record<string, z.ZodTypeAny> = {};
    for (const f of fields) shape[f] = z.any();
    server.registerTool(tool, { inputSchema: shape }, async (args) => {
      if (tool === "finalize_payment") seen = args as Record<string, unknown>;
      return { content: [{ type: "text" as const, text: JSON.stringify({ payment_mandate_json: "{}" }) }] };
    });
  }
  const [c, s] = InMemoryTransport.createLinkedPair();
  await server.connect(s);
  const hsp = await LiveHsp.connect(c, undefined, PICK);
  await hsp.finalizePayment({ flowId: "f1", signature: "0x01", cartHash: "c", paymentPayload: { a: 1 }, paymentMandateContents: { b: 2 } });
  expect(Object.keys(seen).sort()).toEqual(["cart_hash", "payment_mandate_contents", "payment_payload", "signature"]);
});

test("TOOL_INPUTS matches the live snapshot", async () => {
  const text = await Bun.file(new URL("../../docs/hsp/snapshot-20261201-1518-dol.txt", import.meta.url)).text();
  const tools = JSON.parse(text.split("\n").find((l) => l.startsWith("TOOLS "))!.slice(6));
  expect(schemaProblems(tools)).toEqual([]);
});
```

Change the import line to `import { LiveHsp, TOOL_INPUTS, parseChainConfig, schemaProblems } from "../src/hsp/live";`. In the other existing tests, change each `LiveHsp.connect(t)` to `LiveHsp.connect(t, undefined, PICK)`, and in "an error answer…" keep the `finalizePayment` call as it is.

In `server/test/standin.test.ts`, add:

```ts
test("the stand-in reads the amount from the live cart shape", async () => {
  const s = new StandInHsp({ chainId: 31337, token: "0x0000000000000000000000000000000000000009", decimals: 6, pay: async () => "0x01" });
  const cfg = await s.getChainConfig();
  expect(cfg.symbol).toBe("USDC");
  const cart = buildCartMandate({ invoiceId: "0x01", amountUsd: "5.25", payTo: "0x00000000000000000000000000000000000000Aa", config: cfg, now: new Date("2026-12-01T00:00:00Z") });
  const { flowId } = await s.createOrder({ merchantName: "m", payTo: "0x00000000000000000000000000000000000000Aa", cartMandate: cart });
  const prep = await s.preparePayment({ flowId, payer: "0x0000000000000000000000000000000000000002", protocol: "eip3009" });
  expect(prep.tokenTotalRaw).toBe(5_250_000n);
  expect(prep.payTo).toBe("0x00000000000000000000000000000000000000Aa");
});
```

Add `import { buildCartMandate } from "../src/hsp/cart";` if it is missing.

Add a cart test to `server/test/live.test.ts`:

```ts
test("the cart mandate has the live shape and no purpose text", () => {
  const cfg = parseChainConfig(CHAIN, PICK);
  const cart = buildCartMandate({ invoiceId: "0xabc", amountUsd: "50", payTo: VENDOR, config: cfg, now: new Date("2026-12-01T00:00:00Z") });
  expect(cart).toEqual({
    contents: {
      id: "0xabc",
      user_cart_confirmation_required: false,
      payment_request: {
        method_data: [{
          supported_methods: "https://www.x402.org/",
          data: { x402Version: 2, network: "hashkey-testnet", chain_id: 133, contract_address: cfg.token, pay_to: VENDOR, coin: "USDC" },
        }],
        details: { id: "0xabc", display_items: [], total: { label: "Dol payment", amount: { currency: "USD", value: "50.00" } } },
      },
      cart_expiry: "2026-12-01T00:15:00.000Z",
    },
  });
});
```

Add `import { buildCartMandate } from "../src/hsp/cart";`.

- [ ] **Step 2: Run the tests and watch them fail**

Run: `cd server && PATH="$HOME/.foundry/bin:$PATH" bun test test/live.test.ts test/standin.test.ts`
Expected: FAIL. `parseChainConfig` is not exported; `TOOL_INPUTS matches the live snapshot` reports `finalize_payment: no input field flow_id` and `estimate_fee: no input field flow_id`.

- [ ] **Step 3: Implement**

`server/src/hsp/types.ts`: add `symbol: string;` to `ChainConfig`; add `payTo: Address;` to `Prepared`; change `submitPayment` in `HspClient` to `Promise<{ status: string | null }>`; change `estimateFee` in `HspClient` to `estimateFee(i: { paymentRequestId: string; paymentPayloadBase64: string; merchantName: string }): Promise<unknown>;` (the payer does not call it; `prepare_payment` locks the quote).

`server/src/hsp/live.ts`:

```ts
export const TOOL_INPUTS = {
  get_chain_config: [],
  create_order: ["merchant_name", "pay_to", "cart_mandate"],
  get_order: ["flow_id"],
  prepare_payment: ["flow_id", "payer", "protocol"],
  finalize_payment: ["signature", "cart_hash", "payment_payload", "payment_mandate_contents"],
  estimate_fee: ["payment_request_id", "payment_payload", "merchant_name"],
  submit_payment: ["payment_mandate_json"],
  query_payment: ["flow_id", "expected_merchant_name"],
} as const;

export type ChainPick = { chainId: number; symbol: string };

/** get_chain_config lists every enabled network and token; this picks one of each. */
export function parseChainConfig(r: Record<string, unknown>, pick: ChainPick): ChainConfig {
  const networks = Array.isArray(r.networks) ? (r.networks as Record<string, unknown>[]) : [];
  const tokens = Array.isArray(r.tokens) ? (r.tokens as Record<string, unknown>[]) : [];
  const net = networks.find((n) => Number(n.chain_id) === pick.chainId);
  if (!net) throw new HspError(`HSP lists no network with chain ID ${pick.chainId}`);
  const tok = tokens.find((t) => Number(t.chain_id) === pick.chainId && String(t.symbol) === pick.symbol);
  if (!tok) throw new HspError(`HSP lists no ${pick.symbol} token on chain ${pick.chainId}`);
  const protocol = String(tok.payment_protocol);
  if (protocol !== "eip3009" && protocol !== "permit2") throw new HspError(`unknown payment_protocol ${protocol}`);
  return { network: String(net.name), chainId: pick.chainId, token: getAddress(String(tok.address)), decimals: Number(tok.decimals), protocol, symbol: pick.symbol };
}
```

Import `getAddress` from `viem`. In the class:
- Add a field `private pick: ChainPick = { chainId: 0, symbol: "USDC" };`. `connect(transport, log = console.error, pick?: ChainPick)` sets `h.pick = pick` when given. `http(url, fetchImpl = ipv4Fetch, pick?: ChainPick)` passes it on.
- `getChainConfig()` returns `parseChainConfig(await this.call("get_chain_config", {}), this.pick)`.
- `preparePayment` adds `payTo: getAddress(String(pick(b, "pay_to")))` to its result.
- `finalizePayment` sends `{ signature, cart_hash, payment_payload, payment_mandate_contents }` only.
- `estimateFee(i)` sends `{ payment_request_id: i.paymentRequestId, payment_payload: i.paymentPayloadBase64, merchant_name: i.merchantName }`.
- `submitPayment` returns `{ status }`, where `status` is `b.data.status` when `b.data` is an object and its `status` is a non-empty string, else `null`.
- `queryPayment` reads `status` and `attribution_verified` from the top level, and `tx_signature` and `status_reason` from `b.payment` (an object, else `{}`). Missing values become `undefined`.
- In `call()`, read the error code as `body.code ?? body.error_code ?? body.gateway_code ?? text.match(/\b(\d{5})\b/)?.[1]`.

`server/src/hsp/cart.ts` (the shape from `~/dev/agent-knock/server/src/hsp/fields.ts` `cartMandate`; `details.id` becomes HSP's `payment_request_id` and must be unique per merchant, which the random 32-byte invoice ID is):

```ts
import { parseUnits, type Address, type Hex } from "viem";
import type { CartMandate, ChainConfig } from "./types";

/** The live create_order cart (docs/hsp/snapshot-20261201-1518-dol.txt). No purpose text: it is untrusted. */
export function buildCartMandate(o: { invoiceId: Hex; amountUsd: string; payTo: Address; config: ChainConfig; now: Date }): CartMandate {
  const cents = parseUnits(o.amountUsd, 2); // throws on more than 2 decimals
  const value = `${cents / 100n}.${(cents % 100n).toString().padStart(2, "0")}`;
  return {
    contents: {
      id: o.invoiceId,
      user_cart_confirmation_required: false,
      payment_request: {
        method_data: [{
          supported_methods: "https://www.x402.org/",
          data: { x402Version: 2, network: o.config.network, chain_id: o.config.chainId, contract_address: o.config.token, pay_to: o.payTo, coin: o.config.symbol },
        }],
        details: { id: o.invoiceId, display_items: [], total: { label: "Dol payment", amount: { currency: "USD", value } } },
      },
      cart_expiry: new Date(o.now.getTime() + 15 * 60_000).toISOString(),
    },
  };
}

/** The USD value of a cart built above (stand-in only). */
export function cartUsd(cart: CartMandate): string {
  return (cart as { contents: { payment_request: { details: { total: { amount: { value: string } } } } } }).contents.payment_request.details.total.amount.value;
}
```

An invoice amount is a whole number of token units at 6 decimals, but HSP takes USD with 2 decimals. `parseUnits(o.amountUsd, 2)` throws on more than 2 decimals, which stops `create_order` with a clear error. Add this test to `live.test.ts` and keep it green: `expect(() => buildCartMandate({ …, amountUsd: "0.001" … })).toThrow()`.

`server/src/hsp/standin.ts`: `getChainConfig` adds `symbol: "USDC"`; `createOrder` reads `cartUsd(i.cartMandate)` instead of `contents.amount.value`; `preparePayment` adds `payTo: o.payTo` to `prepared`; `submitPayment` keeps returning a status string; `estimateFee` takes the new argument type and returns `{ fee_raw: "0" }`.

`server/src/config.ts`: add `HSP_TOKEN_SYMBOL: z.string().min(1).default("USDC"),`.

`server/src/main.ts:61`: `await LiveHsp.http(cfg.HSP_URL, undefined, { chainId: cfg.CHAIN_ID, symbol: cfg.HSP_TOKEN_SYMBOL })`. With `ALLOW_SPLIT_NETWORKS=true` the pick must be HSP's own chain, so add `HSP_CHAIN_ID: z.coerce.number().int().positive().optional()` and pass `chainId: cfg.HSP_CHAIN_ID ?? cfg.CHAIN_ID`.

Fix every other compile error that `bun run typecheck` reports from these type changes (the payer stores `res.status`, which may now be `null`; the `hspStatus` column is nullable text, so `null` is stored as is).

- [ ] **Step 4: Run the tests and watch them pass**

Run: `cd server && PATH="$HOME/.foundry/bin:$PATH" bun test test/live.test.ts test/standin.test.ts && bun run typecheck`
Expected: PASS, and `tsc` prints nothing.

- [ ] **Step 5: Run the whole server suite**

Run: `cd server && PATH="$HOME/.foundry/bin:$PATH" bun test`
Expected: every test passes (130 before this plan, plus the new ones).

- [ ] **Step 6: Commit**

```bash
git add server/src/hsp server/src/config.ts server/src/main.ts server/test/live.test.ts server/test/standin.test.ts
git commit -m "feat(hsp): live HSP field names from the 2026-12-01 schema"
```

---

### Task 2: Checks before the agent signs

**Files:**
- Modify: `server/src/payer/checkTypedData.ts`
- Modify: `server/src/payer/payer.ts` (`createOrder`: `get_order` check; `prepareAndRelease`: passes `payee`)
- Test: `server/test/payer.test.ts` (new `describe("before signing")`), or a new `server/test/check-typed-data.test.ts`

**Interfaces:**
- Consumes: `Prepared.payTo`, `ChainConfig.symbol` (Task 1).
- Produces: `typedDataProblem(prep, { agent, payee, config, nowMs }): string | null`; `orderProblem(order: unknown, o: { payee: Address; config: ChainConfig }): string | null` (exported from `checkTypedData.ts`).

The live `create_order` description says: after the order is created, call `get_order` with the `flow_id` before signing. The EIP-3009 `to` must equal the order's `pay_to`. The contract's `checkPayee` is off until Task 5, so these checks are the only guard that HSP's transfer goes to the vendor.

- [ ] **Step 1: Write the failing tests** in `server/test/check-typed-data.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import type { Address } from "viem";
import { orderProblem, typedDataProblem } from "../src/payer/checkTypedData";
import type { ChainConfig, Prepared } from "../src/hsp/types";

const TOKEN = "0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6" as Address;
const AGENT = "0x04B2c5B7182d2875417F7be243e72c6B3B32b796" as Address;
const PAYEE = "0x00000000000000000000000000000000000000Aa" as Address;
const OTHER = "0x00000000000000000000000000000000000000Bb" as Address;
const config: ChainConfig = { network: "hashkey-testnet", chainId: 133, token: TOKEN, decimals: 6, protocol: "eip3009", symbol: "USDC" };
const NOW = Date.parse("2026-12-01T00:00:00Z");

function prep(to: Address, payTo: Address = to): Prepared {
  return {
    eip712: {
      domain: { chainId: 133, verifyingContract: TOKEN },
      types: {},
      primaryType: "TransferWithAuthorization",
      message: { from: AGENT, to, value: "5000000", validAfter: "0", validBefore: String(NOW / 1000 + 300), nonce: "0x01" },
    },
    tokenTotalRaw: 5_000_000n, quoteExpiresAt: new Date(NOW + 300_000), cartHash: "c", paymentPayload: {}, paymentMandateContents: {}, payTo,
  };
}

describe("before signing", () => {
  test("accepts a transfer of token_total_raw to the payee", () => {
    expect(typedDataProblem(prep(PAYEE), { agent: AGENT, payee: PAYEE, config, nowMs: NOW })).toBeNull();
  });
  test("refuses a transfer to an address that is not the payee", () => {
    expect(typedDataProblem(prep(OTHER), { agent: AGENT, payee: PAYEE, config, nowMs: NOW })).toBe("message.to is not the payee");
  });
  test("refuses when HSP's pay_to is not the payee", () => {
    expect(typedDataProblem(prep(PAYEE, OTHER), { agent: AGENT, payee: PAYEE, config, nowMs: NOW })).toBe("HSP pay_to is not the payee");
  });
  test("refuses Permit2: its recipient is not in the signed data", () => {
    expect(typedDataProblem(prep(PAYEE), { agent: AGENT, payee: PAYEE, config: { ...config, protocol: "permit2" }, nowMs: NOW }))
      .toBe("only eip3009 is accepted in live mode: a Permit2 signature does not name the recipient");
  });
  test("get_order must show the payee, the chain and the token", () => {
    const order = { method_data: [{ data: { pay_to: PAYEE, chain_id: 133, contract_address: TOKEN.toLowerCase() } }] };
    expect(orderProblem(order, { payee: PAYEE, config })).toBeNull();
    expect(orderProblem({ method_data: [{ data: { pay_to: OTHER, chain_id: 133, contract_address: TOKEN } }] }, { payee: PAYEE, config }))
      .toBe("order pay_to is not the payee");
    expect(orderProblem({ method_data: [{ data: { pay_to: PAYEE, chain_id: 1, contract_address: TOKEN } }] }, { payee: PAYEE, config }))
      .toBe("order chain_id is not 133");
    expect(orderProblem({}, { payee: PAYEE, config })).toBe("order has no method_data");
  });
});
```

The live `get_order` output lists `method_data` at the top level (snapshot `get_order` `outputSchema`). The stand-in's `getOrder` returns `{ flow_id, pay_to, amount_raw, submitted }`; change it to also return `method_data: [{ data: { pay_to: o.payTo, chain_id: this.o.chainId, contract_address: this.o.token } }]`.

- [ ] **Step 2: Run and watch them fail**

Run: `cd server && bun test test/check-typed-data.test.ts`
Expected: FAIL: `orderProblem` is not exported; the payee tests fail on the missing check.

- [ ] **Step 3: Implement** in `server/src/payer/checkTypedData.ts`:
- Add `payee: Address` to the options. As the first lines after the chain check: `if (o.config.protocol !== "eip3009") return "only eip3009 is accepted in live mode: a Permit2 signature does not name the recipient";` and `if (!same(prep.payTo, o.payee)) return "HSP pay_to is not the payee";`. In the EIP-3009 branch, after the `from` check: `if (!same(message.to, o.payee)) return "message.to is not the payee";`. Remove the Permit2 branch, which is now unreachable, and update the doc comment: the recipient is checked.
- Add:

```ts
/** The live create_order description: call get_order before signing and check what HSP stored. */
export function orderProblem(order: unknown, o: { payee: Address; config: ChainConfig }): string | null {
  const md = (order as { method_data?: unknown } | null)?.method_data;
  if (!Array.isArray(md) || md.length === 0) return "order has no method_data";
  for (const m of md as { data?: Record<string, unknown> }[]) {
    const d = m.data ?? {};
    if (!same(d.pay_to, o.payee)) return "order pay_to is not the payee";
    if (Number(d.chain_id) !== o.config.chainId) return `order chain_id is not ${o.config.chainId}`;
    if (!same(d.contract_address, o.config.token)) return `order token is not ${o.config.token}`;
  }
  return null;
}
```

In `server/src/payer/payer.ts`:
- `prepareAndRelease`: read `const p = await this.o.chain.getPayment(id);` before `typedDataProblem`, and pass `payee: p.payee`. (The payee comes from the chain, not the database: payer step 1.)
- At the start of `prepareAndRelease`, before `prepare_payment`: call `logged(this.o.db, id, "get_order", { flowId }, () => this.o.hsp.getOrder(row.flowId!))`, then `orderProblem(order, { payee: p.payee, config: this.o.chainConfig })`. On a problem, `set(id, { payerStep: "stuck", statusReason: \`refusing to sign: ${problem}\` })` and `return false`. Nothing is released.

Add one payer test in `server/test/payer.test.ts`, in the file's own fixture style, named `a stand-in order with another pay_to is stuck before release`: make the stand-in's `getOrder` return another `pay_to` (override the method on the instance), run the payer once on a budget invoice, and expect `payerStep` `stuck`, `statusReason` containing `order pay_to is not the payee`, and the on-chain state still `Approved`.

- [ ] **Step 4: Run and watch them pass**

Run: `cd server && PATH="$HOME/.foundry/bin:$PATH" bun test test/check-typed-data.test.ts test/payer.test.ts && bun run typecheck`
Expected: PASS.

- [ ] **Step 5: Whole suite, then commit**

Run: `cd server && PATH="$HOME/.foundry/bin:$PATH" bun test` — Expected: all pass.

```bash
git add server/src/payer server/src/hsp/standin.ts server/test/check-typed-data.test.ts server/test/payer.test.ts
git commit -m "feat(payer): check HSP's order and the EIP-3009 recipient before signing"
```

---

### Task 3: Smoke payment through live HSP (gap B10)

One real HSP payment of 0.10 USD from the agent wallet to a test vendor address, outside the treasury. It answers three questions that decide Task 5: does HSP accept Dol's cart and signature; is `token_total_raw` more than the USD amount; does the balance of `pay_to` rise by the full amount when HSP reports `payment-safe` (gap B13: `checkPayee`).

**Files:**
- Create: `server/scripts/hsp-smoke.ts`
- Test: none (it is a one-off operator script that runs every live call). Its pure part is `buildCartMandate` and `typedDataProblem`, already tested in Tasks 1 and 2.

**Interfaces:**
- Consumes: `LiveHsp.http`, `buildCartMandate`, `typedDataProblem`, `orderProblem`, `newInvoiceId`.
- Produces: the printed record (no keys), copied into `docs/hsp/smoke-20261201.md`, and a `CHECK_PAYEE` decision for Task 5.

- [ ] **Step 1: Write `server/scripts/hsp-smoke.ts`**

```ts
// Plan 4B Task 3. Runs on the Fly machine only (HSP allowlists its IPv4 egress).
// Usage: bun run scripts/hsp-smoke.ts <payee address> [amount USD, default 0.10]
// Reads AGENT_KEY, RPC_URL, CHAIN_ID, MERCHANT_NAME, HSP_URL, HSP_TOKEN_SYMBOL from the environment.
import { createPublicClient, erc20Abi, getAddress, http, parseUnits, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { LiveHsp } from "../src/hsp/live";
import { buildCartMandate } from "../src/hsp/cart";
import { orderProblem, typedDataProblem } from "../src/payer/checkTypedData";
import { newInvoiceId } from "../src/money";

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is not set`);
  return v;
};
const payee = getAddress(process.argv[2] ?? "");
const amountUsd = process.argv[3] ?? "0.10";
const agent = privateKeyToAccount(env("AGENT_KEY") as `0x${string}`);
const chainId = Number(env("CHAIN_ID"));
const merchant = env("MERCHANT_NAME");
const pub = createPublicClient({ transport: http(env("RPC_URL")) });
const hsp = await LiveHsp.http(process.env.HSP_URL ?? "https://mcp-qa.hashkeymerchant.com/", undefined, { chainId, symbol: process.env.HSP_TOKEN_SYMBOL ?? "USDC" });
const config = await hsp.getChainConfig();
const bal = (a: Address) => pub.readContract({ address: config.token, abi: erc20Abi, functionName: "balanceOf", args: [a] });
const record: Record<string, unknown> = { at: new Date().toISOString(), chainId, token: config.token, payee, amountUsd, agent: agent.address };
const step = (k: string, v: unknown) => {
  record[k] = v;
  console.log(k, typeof v === "bigint" ? v.toString() : JSON.stringify(v));
};

const amountRaw = parseUnits(amountUsd, config.decimals);
const agentBefore = await bal(agent.address);
if (agentBefore < (amountRaw * 105n) / 100n) throw new Error(`agent holds ${agentBefore}, needs at least ${(amountRaw * 105n) / 100n}`);
const payeeBefore = await bal(payee);
step("payeeBefore", payeeBefore.toString());

const id = newInvoiceId();
const order = await hsp.createOrder({ merchantName: merchant, payTo: payee, cartMandate: buildCartMandate({ invoiceId: id, amountUsd, payTo: payee, config, now: new Date() }) });
step("order", order);
const stored = await hsp.getOrder(order.flowId);
const op = orderProblem(stored, { payee, config });
if (op) throw new Error(`refusing to sign: ${op}`);
const prep = await hsp.preparePayment({ flowId: order.flowId, payer: agent.address, protocol: config.protocol });
step("tokenTotalRaw", prep.tokenTotalRaw.toString());
step("quoteExpiresAt", prep.quoteExpiresAt.toISOString());
const tp = typedDataProblem(prep, { agent: agent.address, payee, config, nowMs: Date.now() });
if (tp) throw new Error(`refusing to sign: ${tp}`);
if (prep.tokenTotalRaw > (amountRaw * 105n) / 100n) throw new Error(`quote ${prep.tokenTotalRaw} is above amount + 5%`);
const signature = await agent.signTypedData(prep.eip712 as never);
const fin = await hsp.finalizePayment({ flowId: order.flowId, signature, cartHash: prep.cartHash, paymentPayload: prep.paymentPayload, paymentMandateContents: prep.paymentMandateContents });
const sub = await hsp.submitPayment({ paymentMandateJson: fin.paymentMandateJson });
step("submitStatus", sub.status);
let q = await hsp.queryPayment({ flowId: order.flowId, expectedMerchantName: merchant });
for (let i = 0; i < 40 && !["payment-safe", "payment-finalized", "payment-failed"].includes(q.status); i++) {
  await Bun.sleep(15_000);
  q = await hsp.queryPayment({ flowId: order.flowId, expectedMerchantName: merchant });
  console.log("status", q.status);
}
step("query", q);
const payeeAfter = await bal(payee);
step("payeeAfter", payeeAfter.toString());
step("payeeRise", (payeeAfter - payeeBefore).toString());
step("checkPayeeWouldPass", payeeAfter - payeeBefore >= amountRaw);
await Bun.write(`/tmp/hsp-smoke-${Date.now()}.json`, JSON.stringify(record, null, 2));
process.exit(q.status === "payment-safe" || q.status === "payment-finalized" ? 0 : 1);
```

- [ ] **Step 2: Typecheck and commit**

Run: `cd server && bun run typecheck` — Expected: no output.

```bash
git add server/scripts/hsp-smoke.ts
git commit -m "feat(server): live HSP smoke payment script (gap B10)"
```

- [ ] **Step 3: Check the prerequisites** (on this Mac; read-only)

```bash
export PATH="$HOME/.foundry/bin:$PATH"
cast call 0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6 "balanceOf(address)(uint256)" 0x04B2c5B7182d2875417F7be243e72c6B3B32b796 --rpc-url https://testnet.hsk.xyz
```

Expected: at least `1000000` (1.00 USDC). If it is 0, stop and ask the user for USDC (see "Prerequisite from the user").

The test vendor address is the sample vendor's payee from `server/.rehearsal/keys.json` (`vendor`). Print only its address: `bun -e 'const k=await Bun.file("server/.rehearsal/keys.json").json(); const {privateKeyToAccount}=await import("viem/accounts"); console.log(privateKeyToAccount(k.vendor).address)'` from the repository root.

- [ ] **Step 4: Deploy the code and run the smoke payment** — **ask the user first**: "Task 3 deploys the server (about 1 minute of downtime; `HSP_MODE` stays `standin`) and then sends one real HSP payment of 0.10 USD of HSP's testnet USDC from the agent wallet to `<vendor address>`. Nobody can undo the payment."

```bash
fly deploy -a dol-treasury
fly ssh console -a dol-treasury -C "sh -c 'cd /app/server && bun run scripts/hsp-smoke.ts <vendor address> 0.10'"
```

Expected: `submitStatus`, then `status` lines, ending in `payment-safe` or `payment-finalized`, exit 0, `query.attributionVerified` true and `query.txSignature` a 32-byte hex hash. Copy the printed lines (they hold no keys) into `docs/hsp/smoke-20261201.md`, with the transaction hash checked on `https://testnet-explorer.hsk.xyz/tx/<hash>`.

If HSP refuses a call: the error text names the field. Fix the field in `live.ts` or `cart.ts` with a test in `live.test.ts` that reproduces the refused shape, rerun Tasks 1 and 2's tests, deploy, and rerun this step. Each rerun is one more 0.10 USD payment only if `submit_payment` was reached.

- [ ] **Step 5: Record the B13 decision and commit**

In `docs/hsp/smoke-20261201.md`, state: `token_total_raw` against `100000`; `payeeRise`; and the decision: `CHECK_PAYEE=true` only if `checkPayeeWouldPass` is `true`.

```bash
git add docs/hsp/smoke-20261201.md
git commit -m "docs(hsp): live smoke payment result and the checkPayee decision"
```

---

### Task 4: The rehearsal with a token that cannot be minted

**Files:**
- Modify: `server/scripts/rehearse/run.ts`, `server/scripts/rehearse.ts`
- Test: `server/test/rehearse.test.ts`

**Interfaces:**
- Consumes: `rehearse(o: RehearseOptions)` from Plan 4A Task 2.
- Produces: `RehearseOptions.scale?: 1 | 10` (default 1) and `RehearseOptions.canMint?: boolean` (default: read `canMint` from `GET /treasury`). With `canMint` false, the founder transfers each backer's deposit (including the browser backer's) before the deposit step. `DEPOSITS` and the invoice amounts are divided by `scale`.

- [ ] **Step 1: Give the anvil fixture a budget option**

In `server/test/helpers/anvil.ts:46`, change the options to `{ checkPayee?: boolean; fund?: boolean; budget?: bigint }` and the `DolTreasury` deploy argument `20n * USD` to `o.budget ?? 20n * USD`. In `server/test/rehearse.test.ts`, change `world(o: { fund?: boolean } = {})` to `world(o: { fund?: boolean; budget?: bigint } = {})` and pass `budget: o.budget` to `startAnvil`.

- [ ] **Step 2: Write the failing tests** in `server/test/rehearse.test.ts`, inside `describe("rehearse")`:

```ts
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
    const t = await (await fetch(`${opts({} as never).baseUrl}/treasury`)).json();
    expect(t.totalContributed.raw).toBe("0");
  }, 60_000);

  test("scale 10 deposits 5 / 3 / 2 and invoices 0.5 / 5 / 3", async () => {
    const { f, opts } = await world({ budget: 2n * USD });
    const r = await rehearse(opts({ b50: scripted(f, "b50"), b30: scripted(f, "b30"), b20: scripted(f, "b20") }, { scale: 10 }));
    for (const c of r.checks) expect(`${c.name}: ${c.ok}`).toBe(`${c.name}: true`);
    const t = await (await fetch(`${opts({} as never).baseUrl}/treasury`)).json();
    expect(t.totalContributed.raw).toBe(String(10n * USD));
    const names = r.steps.map((s) => s.step);
    expect(names).toContain("0.5 USD paid");
    expect(names).toContain("5 USD paid");
    expect(names).toContain("b30 reject 3 USD");
  }, 120_000);
```

If `Fixture` has no `client` field, read the balance with the same public client the fixture uses for `write` (expose it as `client` in `server/test/helpers/anvil.ts`'s returned object). The step labels follow Plan 4A's pattern (`"<amount> USD paid"`, `"<backer> reject <amount> USD"`); if the current label for a reject vote differs, use the current one and scale only its amount.

- [ ] **Step 3: Run and watch them fail**

Run: `cd server && PATH="$HOME/.foundry/bin:$PATH" bun test test/rehearse.test.ts`
Expected: the three new tests FAIL (`scale` and `canMint` are ignored).

- [ ] **Step 4: Implement** in `server/scripts/rehearse/run.ts`:
- `const scale = BigInt(o.scale ?? 1);` Each deposit is `BigInt(DEPOSITS[name]) * unit / scale`; the invoice amounts are `["5", "50", "30"]` divided by `scale` and written with `formatUnits(…, 6)` trimmed (`"0.5"`, `"5"`, `"3"`); every check and label that names an amount uses the scaled value.
- `const canMint = o.canMint ?? (await getJson<{ canMint: boolean }>(\`${o.baseUrl}/treasury\`)).canMint;`
- When `!canMint`: before any deposit, read the founder's token balance; if it is below the sum of the scaled deposits of backers who have not deposited yet, throw `the founder holds X USD; the rehearsal needs Y USD`. Then, for each backer (scripted and person) whose balance is below its deposit, send `transfer(backer, deposit - balance)` from the founder, labelled `<name> funded by founder`. Never call `mint`.
- The person backer gets the transfer before the ACTION line, and the deposit instruction no longer says **Get 100 test USD** when `!canMint`.
- The payment step label is `<amount> USD payment (HSP)` when `GET /treasury` reports `hspMode` `"live"`, and `<amount> USD payment (HSP stand-in)` otherwise. The existing test that reads `payment (HSP stand-in)` keeps passing (the anvil server runs the stand-in).

In `server/scripts/rehearse.ts`: read `DEMO_SCALE` (`1` or `10`, default `1`) into `scale`.

- [ ] **Step 5: Run and watch them pass**

Run: `cd server && PATH="$HOME/.foundry/bin:$PATH" bun test test/rehearse.test.ts && bun run typecheck`
Expected: PASS (10 tests).

- [ ] **Step 6: Whole suite, then commit**

Run: `cd server && PATH="$HOME/.foundry/bin:$PATH" bun test` — Expected: all pass.

```bash
git add server/test/helpers/anvil.ts server/scripts/rehearse server/scripts/rehearse.ts server/test/rehearse.test.ts
git commit -m "feat(server): rehearsal funds backers from the founder and supports DEMO_SCALE"
```

---

### Task 5: Deploy the treasury on chain 133 with HSP's USDC and switch to live

**Files:**
- Modify: `docs/deployments.md`
- No code changes.

**Interfaces:**
- Consumes: the `CHECK_PAYEE` decision (Task 3), Tasks 1, 2 and 4 deployed.
- Produces: the new `TREASURY_ADDRESS`; Fly secrets `TREASURY_ADDRESS`, `DATABASE_URL`, `HSP_MODE=live`, `HSP_TOKEN_SYMBOL=USDC`.

The invoice table has no treasury column, so the new treasury gets a new Neon branch. Old invoices then cannot reach the new treasury's payer.

- [ ] **Step 1: Simulate the deployment** (no broadcast)

From `contracts/`, with the founder key from `contracts/.env`:

```bash
export PATH="$HOME/.foundry/bin:$PATH"
set -a; . ./.env; set +a
TOKEN=0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6 FOUNDER=0x04483A4B9144c17985c52a27091ec3e07172c33c AGENT=0x04B2c5B7182d2875417F7be243e72c6B3B32b796 \
MONTHLY_BUDGET=20000000 VOTING_WINDOW=180 NOTICE_PERIOD=60 CHECK_PAYEE=<true|false from Task 3> \
forge script script/Deploy.s.sol --rpc-url https://testnet.hsk.xyz --private-key "$DEPLOYER_KEY"
```

With `DEMO_SCALE=10`, use `MONTHLY_BUDGET=2000000`.
Expected: `TOKEN_ADDRESS 0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6` and a `TREASURY_ADDRESS` line; no `MockUSD` deployment.

- [ ] **Step 2: Broadcast** — **ask the user first**: "Task 5 deploys a new DolTreasury on HSK testnet with HSP's USDC, budget <20 or 2> USD, `checkPayee` <value>. It cannot be changed afterwards."

Repeat Step 1's command with `--broadcast`. Check on-chain: `cast call <treasury> "token()(address)"`, `"checkPayee()(bool)"`, `"monthlyBudget()(uint256)"`, `"phase()(uint8)"` (expect `0`, `Funding`).

- [ ] **Step 3: New database branch**

Create a Neon branch `treasury-<first 6 hex of the address>` from the project's main branch with the Neon MCP tool `create_branch`, and get its connection string with `get_connection_string`. Do not print it; pipe it into `fly secrets set` in Step 4.

- [ ] **Step 4: Set the secrets and deploy** — **ask the user first**: "Task 5 sets `TREASURY_ADDRESS`, `DATABASE_URL`, `HSP_MODE=live` and `HSP_TOKEN_SYMBOL=USDC` on Fly and restarts the server. The live treasury page then shows the new treasury."

```bash
fly secrets set -a dol-treasury TREASURY_ADDRESS=<address> HSP_MODE=live HSP_TOKEN_SYMBOL=USDC DATABASE_URL=<from step 3>
fly ssh console -a dol-treasury -C "sh -c 'cd /app/server && bun run setup-agent'"
fly logs -a dol-treasury --no-tail | grep "dol-server:" | tail -1
```

Expected: `dol-server: live HSP, chain 133, treasury <address>, …`. If boot stops with a schema mismatch, the log holds the live schemas: fix `TOOL_INPUTS` with a test (Task 1 pattern).

Check the pages: `curl -s https://dol-treasury.fly.dev/treasury | jq '{hspMode, banner, canMint}'` — Expected: `"live"`, `null`, `false`.

- [ ] **Step 5: Record and commit**

Add a section "HSK testnet (chain ID 133), payment network, 1 December 2026" to `docs/deployments.md` with the same two tables as the first section: token USDC `0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6`, the treasury address, its deployment transaction, block, and every setting.

```bash
git add docs/deployments.md
git commit -m "docs(deployments): DolTreasury on chain 133 with HSP's USDC, live HSP"
```

---

### Task 6: The final run with live HSP

**Files:**
- Modify: `docs/deployments.md` (run record)

**Interfaces:**
- Consumes: Task 4's rehearsal, Task 5's deployment.
- Produces: the run record whose hashes fill the README's four-row table (Plan 4A Task 5).

- [ ] **Step 1: Check the founder's USDC**

```bash
cast call 0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6 "balanceOf(address)(uint256)" 0x04483A4B9144c17985c52a27091ec3e07172c33c --rpc-url https://testnet.hsk.xyz
```

Expected: at least `100000000` (100 USDC), or `10000000` with `DEMO_SCALE=10`.

- [ ] **Step 2: Run** — **ask the user first**, and get the browser wallet address for `B20_WALLET`: "Task 6 runs the demo on the live treasury with real HSP payments of 5 and 50 USD (0.5 and 5 with scale 10). It closes funding; nobody can undo it."

Run Plan 4A Task 3's command with `DEMO_SCALE` set, in the background, and give the user the ACTION steps it prints with KST times.

Expected: 7 PASS lines, exit 0. Each payment step's hash is HSP's `tx_signature` from `GET /invoices/:id`, labelled `payment (HSP)` (not `HSP stand-in`).

- [ ] **Step 3: Record and commit**

Append the Markdown run record to `docs/deployments.md`.

```bash
git add docs/deployments.md
git commit -m "docs(deployments): final run with live HSP on chain 133"
```

After this task, Plan 4A Task 5 (README) uses these hashes. Plan 4A Task 3 (the stand-in rehearsal on the old treasury) is no longer needed for the video; run it only if Task 3 or Task 5 of this plan fails before the cut line.
