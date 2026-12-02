# Runbook

This runbook is for the operator of the Fly app `dol-treasury`. Each section gives the symptoms, the commands, and what to verify after. For the trust model and the known limits, read `SECURITY.md`.

## Before you start

**Where the commands run**

| Command | Runs on | Needs |
| --- | --- | --- |
| `fly ...` | Your computer | `flyctl`, signed in to the Fly organization that owns `dol-treasury` |
| `curl ...` | Your computer | Nothing |
| `fly ssh console -a dol-treasury -C "..."` | The Fly machine, in `/app/server` | The machine's secrets and `[env]` values, which the scripts read |
| `forge`, `cast` | Your computer, from `contracts/` | Foundry, and `contracts/.env` (git-ignored) |
| `bun run backer-agent` | Your computer, from `server/` | Bun, `server/.env.local` and `server/.rehearsal/keys.json` (both git-ignored) |
| SQL queries | The Neon SQL editor, on the treasury's branch | Access to the Neon project |

**Values used below**

- `<invoiceId>` is `0x` followed by 64 hex characters. It is in the vendor's answer and on the treasury page.
- `<treasury>` is the `DolTreasury` address. For the live treasury, see `docs/deployments.md`.
- `<token>` is the token address. On Ethereum Sepolia it is the USDC address in `docs/deployments.md`.
- `<rpc>` is the RPC URL in `fly.toml` (`RPC_URL`).

**How the server works, in short**

- One process runs three jobs every 5 seconds: `sync`, `closer` and `payer` (`server/src/main.ts`, `boot`). A failure in one job does not stop the others.
- The chain decides each payment state. The database holds the HSP progress (`payer_step`, `flow_id`, quote, status).
- Each invoice has a `payer_step`: empty, `ordered`, `released`, `signed`, `submitted`, `settled`, `returned` or `stuck` (`server/src/db/schema.ts`).
- The payer does nothing more for an invoice in `returned` or `stuck`. Only the operator can continue it.

## 1. Check health

**Symptoms**: none. Do this after each deploy, and when a page does not load.

1. Check that the process answers.

   ```bash
   curl -s https://dol-treasury.fly.dev/healthz
   ```

   Expected: `{"ok":true}`. This shows only that the HTTP server runs.

2. Check the treasury view. It reads the chain.

   ```bash
   curl -s https://dol-treasury.fly.dev/treasury | jq '{hspMode, banner, chainId, treasury, phase, budgetLeft, agentWalletBalance}'
   ```

   Expected: `hspMode` is `"live"`, `banner` is `null`, `chainId` is `11155111`, and `treasury` is the address in `docs/deployments.md`. `agentWalletBalance.raw` is `"0"` unless a payment is between release and HSP payment.

3. Read the boot line.

   ```bash
   fly logs -a dol-treasury --no-tail | grep "dol-server:" | tail -1
   ```

   Expected: `dol-server: live HSP, chain 11155111, treasury <treasury>, agent <agent>, relayer <relayer>, adopted <n> locks`.

4. Look for job failures.

   ```bash
   fly logs -a dol-treasury --no-tail | grep " failed: "
   ```

   Expected: no lines. A line starts with the job name (`sync`, `closer` or `payer`).

5. Check the machine.

   ```bash
   fly status -a dol-treasury
   ```

   Expected: one machine in the `started` state.

**Boot errors** (`server/src/main.ts`, `boot`; `server/src/config.ts`, `loadConfig`)

| Log text | Cause | Action |
| --- | --- | --- |
| `Invalid settings: ...` | A secret or `[env]` value is missing or has the wrong form | Fix the named setting |
| `AGENT_KEY and RELAYER_KEY must be different wallets` | The two keys are the same | Set a different `RELAYER_KEY` (section 7) |
| `RPC_URL serves chain ..., but CHAIN_ID is ...` | `RPC_URL` and `CHAIN_ID` do not match | Fix `fly.toml` |
| `the treasury's agent is ..., but AGENT_KEY is ...` | `AGENT_KEY` is not the contract's agent | Set the correct `AGENT_KEY` |
| `the agent wallet has no allowance to the treasury` | `setup-agent` did not run for this treasury | Run `setup-agent` (section 8, step 4) |
| `HSP schema mismatch: ...` | HSP changed a tool | Read the live schemas in the log and fix `TOOL_INPUTS` in `server/src/hsp/live.ts` |
| `HSP token has ... decimals` or `HSP pays on chain ...` | HSP's network or token is not the treasury's | Check `CHAIN_ID`, `HSP_TOKEN_SYMBOL` and the treasury token |
| An error from the HSP connection, or 403 | HSP refuses the server's address | Section 6 |

## 2. An invoice is stuck

**Symptoms**

- `GET /invoices/<invoiceId>` shows `"status": "stuck"` and a `statusReason`.
- Or the status stays `paying` for more than 10 minutes, with no new `statusReason`.

```bash
curl -s https://dol-treasury.fly.dev/invoices/<invoiceId> | jq '{status, statusReason, paymentTxHash}'
```

**Find the details.** Run this in the Neon SQL editor, on the treasury's branch:

```sql
select payer_step, contract_state, flow_id, hsp_status, token_total_raw,
       quote_expires_at, signature_valid_before, signed_at, renewals, settle_attempts, status_reason
from invoices where id = '<invoiceId>';

select tool, gateway_code, error, at from hsp_events
where invoice_id = '<invoiceId>' order by at desc limit 20;
```

The invoice ID in the database is in lower case.

**Read the on-chain state.**

```bash
cast call <treasury> "getPayment(bytes32)((address,uint256,bytes32,uint8,uint64,uint256,uint256,uint256,bytes32,uint256))" <invoiceId> --rpc-url <rpc>
```

The fourth value is the state: 1 `Voting`, 2 `Approved`, 3 `Rejected`, 4 `Released`, 5 `Paid`.

**Ask HSP about the payment.** This command only polls. It never pays.

```bash
fly ssh console -a dol-treasury -C "sh -c 'cd /app/server && bun run scripts/hsp-smoke.ts --query <flow_id> <payee>'"
```

It prints `SMOKE status ...` lines, then the payee's balance. It polls for up to 10 minutes, every 15 seconds, until a final status.

### What each reason means

| `statusReason` starts with | On-chain state | What to do |
| --- | --- | --- |
| `create_order gave no clear answer` | `Approved` | Ask HSP if an order with `contents.id` = `<invoiceId>` exists. If none exists, run the retry. |
| `HSP does not know flow` | `Approved` | Run the retry. |
| `HSP refused create_order 3 times` or `HSP refused prepare_payment 3 times` | `Approved` | Read the code in `hsp_events`. Fix the cause, then run the retry. |
| `refusing to sign: ...` | `Approved` | HSP's order or typed data failed a check in `server/src/payer/checkTypedData.ts`. Do not retry until you know why. Nothing was signed. |
| `HSP quote ... is above the release cap` | `Approved` | HSP's fee is above `feeAllowance`. Retry later. |
| `... stopped after 2 quote renewals` | `Approved` | The funds are back in the treasury. Run the retry. |
| `... funds returned to the treasury. Founder: bun run retry` | `Approved` (`payer_step` is `returned`) | Run the retry. |
| `the chain shows Approved after the payment was signed` | `Approved` | Query HSP first. If HSP paid, do not retry: the payee has the money. If HSP did not pay, run the retry. |
| `... the funds left the agent wallet, so HSP may have paid` | `Released` | Query HSP (see above). See "Stuck in Released" below. |
| `PayeeNotCredited after 4 attempts` | `Released` | Section 4. |
| `HSP reports the payment without attribution_verified` | `Released` | Query HSP. See "Stuck in Released" below. |
| `tx_signature is not 32 bytes of hex` | `Released` | Query HSP. See "Stuck in Released" below. |
| `... returnFunds reverted: ...` | `Released` | The agent wallet does not hold the release, or its allowance is gone. See "Stuck in Released" below. |

### Run the retry

`server/scripts/retry.ts` calls `founderRetry` in `server/src/payer/payer.ts`. It sends no transaction. It clears the HSP fields of the invoice (`flow_id`, quote, `signed_at`, status, counters) and sets `payer_step` to empty. The payer then creates one new HSP order on its next run, within about 5 seconds.

The retry refuses to run unless all three conditions are true:

- The on-chain state is `Approved`.
- The agent wallet holds exactly zero tokens.
- `payer_step` is `returned` or `stuck`.

**Caution: query HSP before a retry when the reason says that HSP may have paid. A retry creates a new order, and a second payment cannot be undone.**

1. Run the retry on the Fly machine.

   ```bash
   fly ssh console -a dol-treasury -C "sh -c 'cd /app/server && bun run retry <invoiceId>'"
   ```

   Expected: `invoice <invoiceId> is ready for one new order`.

2. Wait 1 minute. Then read the status.

   ```bash
   curl -s https://dol-treasury.fly.dev/invoices/<invoiceId> | jq '{status, statusReason}'
   ```

   Expected: `status` is `paying`, then `paid` after about 3 to 5 minutes. On Sepolia, `payment-safe` took about 3 minutes after submit (`docs/hsp/smoke-20261202.md`).

### Stuck in Released

The retry does not work in `Released`. The repository has no script for this case.

1. Query HSP with `scripts/hsp-smoke.ts --query` (see above).
2. Read the payee's token balance.

   ```bash
   cast call <token> "balanceOf(address)(uint256)" <payee> --rpc-url <rpc>
   ```

3. If HSP paid and the payee's balance rose by the invoice amount, the payment must be recorded with `recordSettlement(<invoiceId>, <HSP tx hash>)`.
4. If HSP did not pay and the signature deadline has passed, the funds must go back with `returnFunds(<invoiceId>)`.

Both functions are `onlyAgent`. Only the agent key can call them. Give the case to the founder, who decides and sends the transaction.

## 3. The quote expired, or HSP returned code 30043

**Symptoms**

- `hsp_events` has a `finalize_payment` row with `gateway_code` `30043`.
- `statusReason` is `HSP code 30043 at finalize_payment; waiting for the signature deadline`.
- The status stays `paying`. The agent wallet holds the release.

**What the payer does by itself** (`server/src/payer/payer.ts`)

- HSP has seen the signature, so the payer waits until the signature can no longer be used. That time is `signature_valid_before` plus 45 seconds. Live HSP sets `validBefore` to about 60 minutes after `prepare_payment`.
- After that time, if the agent wallet still holds the release, the payer calls `returnFunds` and prepares a new quote for the same order (`renewQuote`).
- If a quote has less than 20 seconds left before signing, the payer renews it at once. No signature exists then, so it does not wait.
- After 2 renewals, the invoice becomes `stuck` with `stopped after 2 quote renewals`.

**What to do**

1. Do nothing while the status is `paying`. Do not run the retry: the state is `Released`, and the retry refuses it.
2. Read `signature_valid_before` with the SQL query in section 2. Expect a change of state about 1 minute after that time.
3. If the invoice becomes `stuck` after 2 renewals, run the retry (section 2).

**Verify**: `renewals` rose by one, `return_tx_hash` is set, and a new `prepare_payment` row is in `hsp_events`.

## 4. PayeeNotCredited retries

**Symptoms**

- HSP reported `payment-safe`, but the status stays `paying`.
- `settle_attempts` rises in the `invoices` row.
- After 4 attempts, the status is `stuck` with `PayeeNotCredited after 4 attempts (gap D3 case 6)`.

**Cause**: `checkPayee` is on for the Sepolia treasury. `recordSettlement` reverts with `PayeeNotCredited` unless the payee's balance rose by at least the invoice amount since `release` (`contracts/src/DolTreasury.sol`, `recordSettlement`).

**What the payer does by itself** (`Payer.settle`): it tries `recordSettlement` after each `query_payment`, at most once every 15 seconds. It tries 4 times in total: the first attempt and 3 retries. Then it marks the invoice `stuck`.

**What to do**

1. Read the payment on-chain (section 2). The last value is `payeeBalanceAtRelease`. The second value is the invoice amount.
2. Read the payee's balance now.

   ```bash
   cast call <token> "balanceOf(address)(uint256)" <payee> --rpc-url <rpc>
   ```

3. If the balance is at least `payeeBalanceAtRelease` plus the amount, the check now passes. Give the case to the founder to call `recordSettlement` with the agent key (section 2, "Stuck in Released").
4. If the balance is lower, query HSP. Find out where the payment went before anybody acts. Do not call `returnFunds` if the agent wallet no longer holds the release: it reverts.

## 5. Returning funds

`returnFunds(invoiceId)` moves a release from the agent wallet back to the treasury. The state goes from `Released` back to `Approved`. It needs the agent wallet's standing allowance, which `setup-agent` gives.

**The payer returns funds by itself in these cases** (`returnWhenSafe`, `renewQuote`):

| Case | Condition |
| --- | --- |
| HSP reports `payment-failed` | After the signature deadline |
| HSP reports `payment-timeout`, or gives no clear answer | After the signature deadline, and only if the agent wallet still holds the release |
| The server restarted after release and before signing | At once (no signature exists) |
| The quote expired, or code 30043 | See section 3 |

The payer never returns funds before the signature deadline plus 45 seconds. Before that time, HSP could still use the signature.

**Verify after a return**

1. `GET /invoices/<invoiceId>` shows `statusReason` ending in `funds returned to the treasury. Founder: bun run retry <invoiceId>`.
2. `GET /treasury` shows `agentWalletBalance.raw` as `"0"`.
3. The on-chain state is `Approved` (2).

Then run the retry (section 2) to pay the invoice again.

## 6. HSP is unreachable, or answers 403

**Symptoms**

- The server does not boot. The log shows an error from the HSP connection.
- Or `statusReason` shows `payer error: ...` with a network error or 403.

**Cause**: HSP accepts requests only from the server's dedicated IPv4 egress address. The Fly app also has an IPv6 egress, and HSP's host has IPv6 records. A plain `fetch` would leave over IPv6 and be blocked. `server/src/hsp/ipv4fetch.ts` (`ipv4Fetch`) connects to the host's IPv4 address and keeps the host name for TLS. `LiveHsp.http` uses `ipv4Fetch` by default (`server/src/hsp/live.ts`).

**What to do**

1. Read the server's outbound address.

   ```bash
   curl -s https://dol-treasury.fly.dev/api/ip
   ```

2. Compare it with the IPv4 address that HSP has on its allowlist. That address is in the team's allowlist request, not in this repository.
3. If the two differ, ask HSP to add the new address. Payments cannot run until HSP confirms.
4. If the addresses match, check that the code still uses `ipv4Fetch`. Run the test from `server/`.

   ```bash
   bun test test/ipv4fetch.test.ts
   ```

5. Test the connection from the machine with a known flow. This command only polls.

   ```bash
   fly ssh console -a dol-treasury -C "sh -c 'cd /app/server && bun run scripts/hsp-smoke.ts --query <flow_id> <payee>'"
   ```

   Expected: a `SMOKE start` line and `SMOKE status` lines. A 403 here means that HSP still refuses the address.

**Verify**: the boot line appears (section 1, step 3), and no `payer failed:` lines follow.

While HSP is down, invoices wait in `Approved` with no order, or in `Released` until the signature deadline. No funds are lost. The payer resumes the same payment when HSP answers again.

## 7. Rotating a key

**Caution: rotating a key restarts the server. Do it when no invoice is in `paying`. Check `GET /treasury` first.**

Put a new key in a file with mode 0600, and import it from the file. Do not type a key on the command line, because the shell keeps a history.

### Relayer key

The relayer is not in the contract. `setup-agent` does not need to run again.

1. Make a new wallet.

   ```bash
   cast wallet new
   ```

2. Send Sepolia ETH to the new address for gas.
3. Write `RELAYER_KEY=<new key>` to a file, for example `server/.env.rotate` (git-ignored by `.env.*`).
4. Import the secret. This restarts the machine.

   ```bash
   fly secrets import -a dol-treasury < server/.env.rotate
   ```

5. Delete the file.
6. Read the boot line (section 1, step 3). Expected: the new relayer address.
7. Move the old relayer's remaining ETH to a wallet that you control.

### Vendor API keys

`VENDOR_API_KEYS` is a comma-separated list. Each key must have at least 24 characters. `setup-agent` does not need to run again.

1. Make a new key.

   ```bash
   openssl rand -hex 24
   ```

2. Write `VENDOR_API_KEYS=<all keys that stay valid, comma-separated>` to `server/.env.rotate`. Leave out the old key.
3. Import the secret, then delete the file.

   ```bash
   fly secrets import -a dol-treasury < server/.env.rotate
   ```

4. Give the new key to the vendor.
5. Verify that the old key is refused. The server checks the key before it does anything else, so this sends no transaction.

   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" -X POST https://dol-treasury.fly.dev/invoices -H "Authorization: Bearer <old key>"
   ```

   Expected: `401`.

The per-key rate limit is in memory, so the restart resets it.

### Agent key

The agent address is `immutable` in `DolTreasury`. The server refuses to boot if `AGENT_KEY` is not the contract's agent. So a new agent key needs a new treasury deployment (section 8).

**Caution: only the agent can release funds. After `start`, backers cannot withdraw. If you replace the agent of an `Operating` treasury, its remaining funds stay in that treasury and nobody can spend them.**

## 8. Deploying a new treasury

Use this for a new rehearsal, a new agent key, or new settings. The budget and the weights cannot be reset, so each full rehearsal needs a new treasury. The `invoices` table has no treasury column, so each treasury needs its own Neon branch.

**Prerequisites**

- `contracts/.env` with `DEPLOYER_KEY` (the founder key). The founder address needs Sepolia ETH for gas.
- The agent address needs Sepolia ETH for gas.
- The HSP token address on the payment network, from `get_chain_config`. On Sepolia it is the USDC address in `docs/deployments.md`.

**Caution: a deployed treasury cannot change its budget, voting window, notice period, agent or `checkPayee`. Check each value before step 2.**

1. Simulate the deployment from `contracts/`. Nothing is sent.

   ```bash
   cd contracts
   set -a; . ./.env; set +a
   TOKEN=<token> FOUNDER=<founder> AGENT=<agent> \
   MONTHLY_BUDGET=2000000 VOTING_WINDOW=180 NOTICE_PERIOD=60 FEE_BPS=500 CHECK_PAYEE=true \
   forge script script/Deploy.s.sol --rpc-url <rpc> --private-key "$DEPLOYER_KEY"
   ```

   Expected: a `TOKEN_ADDRESS` line with `<token>` and a `TREASURY_ADDRESS` line. `MONTHLY_BUDGET` is in raw units: `2000000` is 2 USD at 6 decimals. `Deploy.s.sol` refuses an empty `TOKEN` on any chain except 133 and 31337.

2. Repeat the command of step 1 with `--broadcast`. Note the `TREASURY_ADDRESS`.

3. Check the settings on-chain.

   ```bash
   cast call <treasury> "token()(address)" --rpc-url <rpc>
   cast call <treasury> "agent()(address)" --rpc-url <rpc>
   cast call <treasury> "monthlyBudget()(uint256)" --rpc-url <rpc>
   cast call <treasury> "checkPayee()(bool)" --rpc-url <rpc>
   cast call <treasury> "phase()(uint8)" --rpc-url <rpc>
   ```

   Expected: the values of step 1, and phase `0` (`Funding`).

4. Give the treasury the agent's standing allowance. Do this before the secrets change: the server refuses to boot without it. The command overrides `TREASURY_ADDRESS` for this run only.

   ```bash
   fly ssh console -a dol-treasury -C "sh -c 'cd /app/server && TREASURY_ADDRESS=<treasury> bun run setup-agent'"
   ```

   Expected: `agent <agent> approved treasury <treasury>: <tx hash>`.

   This command uses the `AGENT_KEY` that is on the machine now. For a new agent key, run `setup-agent` on your computer instead. The script reads the same settings as the server (`loadConfig`), so the file needs every required setting: `MERCHANT_NAME`, `DATABASE_URL`, `RPC_URL`, `CHAIN_ID`, `TREASURY_ADDRESS`, `AGENT_KEY` (the new key) and `RELAYER_KEY`. Put them in a git-ignored file, for example `server/.env.newtreasury`, then run this from `server/`:

   ```bash
   bun --env-file=.env.newtreasury run setup-agent
   ```

   Add the new `AGENT_KEY` to the file of step 6.

5. Create a Neon branch named `treasury-<first 6 hex characters of the address>` from the project's main branch. Copy its connection string. Do not print it in a shared terminal. A branch copies its parent's rows: if the parent has rows, empty `invoices`, `hsp_events` and `vote_notes` on the new branch. The server creates the tables at boot (`server/src/db/client.ts`, `openDb`).

6. Write the new values to `server/.env.production` (git-ignored), and stage them. `--stage` sets the secrets without a restart.

   ```bash
   # server/.env.production holds TREASURY_ADDRESS=<treasury> and DATABASE_URL=<connection string>
   # (and AGENT_KEY=<new key> for a new agent key)
   fly secrets import -a dol-treasury --stage < server/.env.production
   ```

7. If the chain changes, update `fly.toml`. `CHAIN_ID` and `RPC_URL` in `[env]` must equal `VITE_CHAIN_ID` and `VITE_RPC_URL` in `[build.args]`. A test checks this (`server/test/read-cache.test.ts`).

8. Deploy.

   ```bash
   fly deploy -a dol-treasury --ha=false --remote-only
   ```

9. Verify.
   1. Do the health check (section 1). The boot line shows the new treasury.
   2. `GET /treasury` shows `phase` `Funding` and `totalContributed` `0`.
   3. Add the new deployment to `docs/deployments.md`: the address, the deployment transaction, the block, every setting, the `setup-agent` transaction and the Neon branch name.

## 9. The guest desk on and off

The guest desk is on only when both `GUEST_DESK_MAX_USD` and `GUEST_DESK_CODE` are set (`server/src/http/guest.ts`, `guestDeskOn`). A guest invoice must be more than the budget left and at most `GUEST_DESK_MAX_USD`. So set `GUEST_DESK_MAX_USD` above the budget left, or no guest invoice is possible.

### Turn it on

1. Make a new desk code of at least 8 characters, and keep it in a shell variable.

   ```bash
   CODE=$(openssl rand -hex 8)
   ```

2. Stage the code as a secret.

   ```bash
   printf 'GUEST_DESK_CODE=%s\n' "$CODE" | fly secrets import -a dol-treasury --stage
   ```

3. In `fly.toml`, add the maximum to `[env]`, for example `GUEST_DESK_MAX_USD = "2"`. Optional: add `GUEST_DEFAULT_PAYEE`, the address that gets paid when a guest gives no payee.
4. Deploy.

   ```bash
   fly deploy -a dol-treasury --ha=false --remote-only
   ```

5. Verify.

   ```bash
   curl -s https://dol-treasury.fly.dev/treasury | jq .guestDesk
   ```

   Expected: `{"maxUsd": "2"}`.

6. Make the QR code for `https://dol-treasury.fly.dev/bill?code=$CODE`. The page reads the code from the link.

### Turn it off after each session

Each session uses a new code, so a code that people saw stops working.

1. Remove `GUEST_DESK_MAX_USD` from `fly.toml`.
2. Remove the code.

   ```bash
   fly secrets unset -a dol-treasury --stage GUEST_DESK_CODE
   ```

3. Deploy.

   ```bash
   fly deploy -a dol-treasury --ha=false --remote-only
   ```

4. Verify. Expected: `null`, then `404`.

   ```bash
   curl -s https://dol-treasury.fly.dev/treasury | jq .guestDesk
   curl -s -o /dev/null -w "%{http_code}\n" -X POST https://dol-treasury.fly.dev/guest/invoices -H "content-type: application/json" -d '{}'
   ```

A guest invoice that is open in `Voting` stays open after the desk closes. The backers decide it, or it is rejected at its deadline.

## 10. Running the backer agents

A backer agent votes for one backer under a written mandate (`server/scripts/backer-agent.ts`). It runs on your computer, not on Fly. The demo has two agents: `b50` (the 5 USD backer, maximum 5 USD) and `b30` (the 3 USD backer, maximum 3 USD). The mandates are in `server/scripts/backer-agent/mandates.ts`.

**Prerequisites**

- `server/.rehearsal/keys.json` holds the `b50` and `b30` keys. The rehearsal script `server/scripts/rehearse.ts` creates this file.
- `server/.env.local` holds `ANTHROPIC_API_KEY=<key>`. Bun reads this file when you run the command from `server/`.
- The keys are the backers of the treasury at `BASE_URL`. The default `BASE_URL` is `https://dol-treasury.fly.dev`.

**Caution: each agent sends real votes. A vote cannot be changed or taken back. The 5 USD backer's no vote alone rejects a payment, so start `b50` with a delay.**

1. In the first terminal, start the 3 USD backer's agent.

   ```bash
   cd server
   BACKER=b30 bun run backer-agent
   ```

2. In the second terminal, start the 5 USD backer's agent with a delay of 45 seconds.

   ```bash
   cd server
   BACKER=b50 VOTE_DELAY_S=45 bun run backer-agent
   ```

   `VOTE_DELAY_S` is the time that the agent waits after it first sees a proposal. With the delay, the `b30` agent votes first.

3. Verify the start. Each agent prints `<name> watching <BASE_URL>/proposals. Mandate: <text>`.
4. Verify each vote. The agent prints `<invoiceId> YES <tx hash> <reason>` or `<invoiceId> NO <tx hash> <reason>`. The vote page shows the reason under **Votes with reasons**.
5. Stop each agent with Ctrl-C after the session.

**Skipped votes**: the agent prints `<invoiceId> skipped: <why>` and does not vote in these cases.

| Message | Meaning |
| --- | --- |
| `the purpose text does not match the on-chain hash; not voting` | The server's purpose text is not the text that the vendor committed to. Investigate the database. |
| `the model gave no decision; not voting` | The model call failed, refused, or gave no valid answer. Check `ANTHROPIC_API_KEY`. |
| `the relay refused the vote: <status> <error>` | The server refused the vote, for example after the deadline or for a second vote. |

The agent polls every 5 seconds. A failed poll prints `poll failed: <message>` and the agent tries again.
