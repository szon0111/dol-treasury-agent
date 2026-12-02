# Dol treasury agent: gap spec

30 November 2026. Status: draft for review.

`docs/SPEC.md` is the source of truth. This document decides only what `SPEC.md`
leaves open, unclear or in conflict with `CLAUDE.md`. Each entry gives the
`SPEC.md` line it fills and the decision.

Fable reviewed every decision in two passes on 30 November. The first pass
listed the gaps. The second pass judged each decision fresh and kept, changed
or added to it. Every decision below is the result after the second pass.
Entries marked **Open** need the user or the organizers.

## A. Facts found during the review

These are not decisions. They change the build order in section E.

1. Agent Knock has no code. `~/dev/agent-knock` holds only
   `CLAUDE.md` and `docs/SPEC.md`. The HSP module that `SPEC.md:118` and
   `SPEC.md:277` say Dol reuses does not exist. Dol builds it, following the
   rules in `agent-knock/docs/SPEC.md:201-248`.
2. No Fly.io app or dedicated IP exists for Dol or for Agent Knock. HSP
   allowlisting therefore has not started from this machine. Nothing live can
   be tested until HSP confirms the IP, so this is the longest-lead item.
3. Foundry is not installed. Bun 1.3.6 and flyctl 0.5.19 are installed.
4. If HSP access never arrives, there is no live payment in any mode. The
   fallback in D2 helps only when HSP works and the contract path fails.

## B. Contract

### B1. `voteBySig` typed data (`SPEC.md:86`, `SPEC.md:190`)

- EIP-712 domain: name `DolTreasury`, version `1`, the chain ID, and the
  contract address.
- Struct: `Vote(bytes32 invoiceId,address payee,uint256 amount,bytes32 purposeHash,bool support)`.
  The contract builds the digest from the stored payment record. A wallet
  therefore shows the real payee and amount, and a signature collected for
  other terms recovers a non-backer. (Changed on 30 November after the final
  review of Plan 1. The first version signed only `invoiceId` and `support`,
  so a server could collect votes for one set of terms and request another.)
- The contract recovers the signer with OpenZeppelin `ECDSA`. The function has
  no `backer` parameter.
- Replay protection is the rule "a backer cannot change a vote"
  (`SPEC.md:105`). A second use of the same signature reverts because that
  backer has already voted. No nonce is needed. The chain ID and the contract
  address in the domain stop a replay on the HSK mainnet copy.
- A signature that recovers to an address with no contribution reverts.

### B2. `feeAllowance` unit (`SPEC.md:71`)

- `feeAllowance` is in basis points. The default is `500` (5%). The cap is
  `amount + amount * feeAllowance / 10000`, rounded down.
- The payer compares `token_total_raw` with the cap before it sends `release`.
  If the quote is over the cap, the payer does not send `release` and marks the
  invoice for the founder.
- On the first live connection, call `estimate_fee` for a 5 USD payment. If the
  fee is more than 0.25 USD, choose a larger `feeAllowance` before the
  payment-network deployment.

### B3. Budget boundary (`SPEC.md:84`)

A request is inside the budget when `amount <= budgetLeft()`. An amount equal
to the remaining budget is approved at once.

### B4. Vote thresholds (`SPEC.md:85`)

- Approved when `2 * yes > totalContributed`.
- Rejected when `2 * no >= totalContributed`.
- With 100 deposited, a 50 to 50 tie is rejected, and the 50 USD backer alone
  can reject but cannot approve. Both conditions cannot be true together.

### B5. Rejection at the deadline (`CLAUDE.md:47-48` against `SPEC.md:87`)

- The contract follows `SPEC.md`. `vote` and `voteBySig` revert when
  `block.timestamp > deadline`. `close` works under the same condition and sets
  `Rejected` if the payment is still `Voting`.
- The closer job calls `close` within 30 seconds of each deadline.
- The server reports `rejected` when the latest block timestamp is past the
  deadline, with the field `closed: false` until `close` confirms. The server
  uses the block timestamp, not its own clock.
- An invoice that timed out cannot be requested again (`SPEC.md:105`). The
  vendor sends a new invoice.

### B6. Returned payments and the budget (`SPEC.md:90`)

`returnFunds` does not give the amount back to the budget, because the payment
is `Approved` again and still owed. There is no cancel function. D3 decides
what happens to a returned payment. The README lists this as a fourth limit.

### B7. Fees and the budget (`SPEC.md:84`, `SPEC.md:88`)

`spentThisPeriod` counts the invoice amount only. The fee part of a release, up
to the fee allowance, is outside the budget. The README says so.

### B8. Fuzz invariant (`SPEC.md:196`)

- Each payment record stores `releasedAmount`, set by `release` and cleared by
  `returnFunds`.
- Invariant: `token.balanceOf(treasury) + sum(releasedAmount)` over payments in
  `Released` or `Paid` equals `totalContributed`.
- The fuzz handler never sends tokens straight to the contract. A direct
  transfer would break the equality, and that is accepted.

### B9. Period roll and phase checks (`SPEC.md:70`)

- `budgetLeft()` is a view. It returns `monthlyBudget` when the current period
  has ended, and `monthlyBudget - spentThisPeriod` otherwise.
- `requestPayment` rolls the period first. After several empty periods,
  `periodStart` moves forward by a whole number of 30-day periods, so periods
  stay aligned to `start`.
- `requestPayment` reverts in `Funding`.
- `start` reverts when `totalContributed` is zero. With zero, every vote would
  be rejected at once.

### B10. Types (`SPEC.md:84`)

- `invoiceId` is `bytes32`. The server creates it as 32 random bytes and shows
  it as `0x` followed by 64 hex characters. The cart `contents.id` is that
  66-character string. An HSP length limit is not known.
- The server writes the `invoices` row before it sends `requestPayment`.
  Otherwise a crash between the two leaves an `Approved` payment that the payer
  never sees (see B11).
- `purposeHash` is `keccak256` of the UTF-8 purpose text.
- `amount`, `tokenAmount` and `releasedAmount` are `uint256` in raw token units.
  The server parses the USD amount as a decimal string, never as a float, and
  converts it with the decimals from `get_chain_config`. The contract does not
  assume 6 decimals.
- `txHash` is `bytes32`. The first live step is one smoke payment through HSP
  from the agent wallet, funded by hand, with no treasury. If its
  `tx_signature` is not 32 bytes of hex, `txHash` changes to `string` before
  the payment-network deployment.

### B11. Reading payments (`SPEC.md:143` against `CLAUDE.md:59`)

`returnFunds` emits `Returned`, not `Approved`, so the payer cannot rely on
`Approved` events. The payer reads state. The contract adds a view
`getPayment(invoiceId)` that returns the full record. The database supplies the
list of invoice IDs to check, and the chain decides the state of each one.

### B12. Tokens and deployments

- The HSK testnet deployment uses `MockUSD`, an ERC-20 with an open `mint`. Its
  decimals are a constructor argument, default 6, so it can match the HSP token
  in the fallback (D2). It is for tests only and is never deployed on mainnet.
- On the payment network, the treasury uses the token that `get_chain_config`
  returns.
- The budget and the weights cannot be reset (`CLAUDE.md:51`), so each full
  rehearsal needs a new deployment. Deployment is one command, and the server
  reads the address from the `TREASURY_ADDRESS` setting.
- **Open:** the HSK mainnet copy needs a real stablecoin address on chain 177
  as its `token` argument. No file gives one.
- **Open:** the three backer wallets need 100 USD of HSP's test token in total.
  No faucet is named. If the token is scarce, the demo numbers scale down, for
  example deposits of 5 / 3 / 2 and a budget of 2.

### B13. Settlement check (`SPEC.md:104`; Plan 1 review)

- Constructor argument `checkPayee` (immutable `bool`). `release` stores the
  payee's token balance in `Payment.payeeBalanceAtRelease`.
  `recordSettlement` reverts with `PayeeNotCredited` unless the payee's
  balance is at least that snapshot plus the invoice `amount`. `returnFunds`
  clears the snapshot; the next `release` takes a new one, so quote renewal
  (D3 case 4) still works.
- Off by default. Step 6 turns it on, in the redeployment on the payment
  network, only if the smoke payment (B10) shows that the balance of
  `pay_to` has risen by at least the invoice amount when HSP reports
  `payment-safe`. It is off in the D2 fallback, because the payee is paid on
  another chain.
- What it guarantees: a false hash cannot free the single release slot, so
  a dishonest agent can take at most one voted payment. It does not protect
  the budget, because inside the budget the agent chooses the payee, and it
  can be satisfied by other income of the payee.

### B14. Closing funding, notice period, withdrawal (`SPEC.md:26`, `:63`; Plan 1 review)

- Phases `Funding`, `Closing`, `Operating`. `closeFunding()` (founder, from
  `Funding`) sets `Closing` and `closedAt` and emits
  `FundingClosed(startableAt)`. `deposit` works only in `Funding`.
- `start()` works only from `Closing`, and only when `block.timestamp` is at
  least `closedAt + noticePeriod`; otherwise `NoticeNotOver`. It keeps the
  `NothingDeposited` check, for the case where every backer left.
- `withdraw()` works in `Funding` and `Closing`. It returns the caller's full
  contribution, lowers `totalContributed` and emits `Withdrawn`. A caller with
  no contribution gets `NotBacker`.
- Constructor argument `noticePeriod`, in seconds. Demo: 60.
- Server and pages: `GET /treasury` returns `phase`, `closedAt` and
  `noticePeriod`. The treasury page shows a **Withdraw** button before
  `start` and a countdown in `Closing`. The demo adds one founder transaction
  and a 60-second wait.
- Residual limit: if other backers leave during the notice, a backer who
  stays can become the majority.

## C. Server

### C1. Who may send invoices (`SPEC.md:125`)

`POST /invoices` needs a vendor key in the `Authorization: Bearer` header. Keys
come from the `VENDOR_API_KEYS` secret. The limit per key is set by
`VENDOR_RATE_LIMIT_PER_HOUR`, default 60. `/pay.md` explains the header and how
a vendor gets a key, but holds no key. Without a key, anybody could spend the
budget on any payee once the URL is public.

### C2. "Wallet balance" in `GET /treasury` (`SPEC.md:132`)

It is the treasury contract's token balance. The response also gives the agent
wallet's token balance as a separate field, so a held release is visible.

### C3. Wallets, transaction queues and machines

- A separate relayer wallet sends `voteBySig` and `close`. The agent wallet
  sends only `requestPayment`, `release`, `recordSettlement` and `returnFunds`
  (`SPEC.md:153`). Vote relays then never delay a `release` inside a quote.
- Each wallet has one in-process transaction queue. The `POST /invoices`
  handler and the payer both send through the agent wallet's queue.
- The Fly.io app runs exactly one machine, always on. Automatic stop and a
  second machine are both turned off, because either would break the payer and
  the closer. The `fly.toml` key names are not yet checked against flyctl
  0.5.19.

### C4. Stored data (`SPEC.md:139`)

- The `invoices` table adds these columns: `payer_step`, `request_tx_hash`,
  `token_total_raw`, `quote_expires_at`, `signature_valid_before`,
  `payment_mandate_json`, `release_tx_hash`, `settle_tx_hash`,
  `return_tx_hash`, `attribution_verified`, `status_reason`, `signed_at`,
  `submitted_at`, `locked_by` and `locked_at`.
- `payer_step` is one of `ordered`, `released`, `signed`, `submitted`,
  `settled`, `returned` and `stuck`.
- `signature_valid_before` is the deadline inside the signed EIP-712 data. D3
  needs it.
- `hsp_events` stores the invoice ID, the tool name, the request, the response,
  the Gateway code and the time of each HSP call.
- A lock never expires by time. Only a new process, at its start on the single
  machine, takes over a lock. A time-based expiry could let a second worker
  start while the first still runs. Postgres session advisory locks are not
  used, because they do not work through Neon's pooled connection.
- On restart, the chain decides first (`getPayment`), then `query_payment` for
  the stored `flow_id`, then the database `payer_step`.

### C5. HSP module and stand-in (`CLAUDE.md:77-79`)

- One TypeScript interface `HspClient` with the eight tools as methods.
- `LiveHsp` calls the MCP endpoint through the MCP TypeScript SDK. On first
  connection it reads the live tool schemas. If a field name differs from the
  interface, it logs the full live schemas and stops.
- `StandInHsp` mimics the eight tools. It can return an expired quote (code
  `30043`), `payment-timeout` and `payment-failed` on request, for the tests.
- The environment variable `HSP_MODE` selects `standin` or `live`. In `standin`
  mode the treasury page shows the banner "HSP stand-in: no real payment".

### C6. Page location (`SPEC.md:118` against `CLAUDE.md:25`)

The pages live in `web/`. The Hono server serves the built `web/` files, so it
is one app on Fly.io.

### C7. Sample vendor agent (`SPEC.md:124`, `SPEC.md:280`)

- A Bun script in `agents/vendor/`, with no language model, so the demo is
  repeatable.
- The script reads `/pay.md` and takes the endpoint and the field names from a
  fenced JSON block in it.
- It sends the 5, 50 and 30 USD invoices to a vendor address that it controls.
  It waits for `paid` on each invoice before it sends the next one, because
  only one release can be open.
- Before submission, give `/pay.md` once to a fresh model-driven agent with no
  other context. Record the result in the README.

### C8. `merchant_name`

Decided 30 November by the user: the team name is `onchaintom`, exactly, in
lower case. The server reads it from the plain setting `MERCHANT_NAME` and uses
the one value for `merchant_name` and `expected_merchant_name`. The server
refuses to start when it is empty or has leading or trailing spaces, in both
HSP modes, because the stand-in checks it too.

Still open: whether HSP ties the allowlisted IP to that name, and whether Agent
Knock uses the same name (`SPEC.md:295`).

## D. Payer and HSP

### D1. Cut-line test (`SPEC.md:34`, `SPEC.md:288`, `CLAUDE.md:13-15`)

The strictest wording applies. At Wednesday 2 December, 12:00 KST, the test is
this: did one live HSP payment complete from a contract `release`? If not, use
the fallback in D2.

### D2. The v0.1 fallback (`SPEC.md:34`)

- `DolTreasury` keeps all its code. It runs on HSK testnet with `MockUSD`,
  deployed at the HSP token's decimals, and holds the deposits, the budget and
  the votes there.
- The agent wallet holds real HSP test tokens on the payment network, funded by
  hand.
- The payer runs the same steps in the same order as in v0.2:
  `create_order`, `prepare_payment`, `release` on HSK testnet for
  `token_total_raw`, sign, `finalize_payment`, `submit_payment`, poll,
  `recordSettlement`, and `returnFunds` on failure. `Released` on HSK testnet
  is the on-chain mark that a payment is in progress, so a restart cannot pay
  twice.
- The fallback is a setting (the treasury chain differs from the payment
  chain), not a second code path. The fallback deployment has `checkPayee`
  off (B13).
- The README says that in this mode the agent wallet, funded by hand with more
  than one payment, holds the money that HSP moves. The contract then does not
  limit the loss to one payment.

### D3. Failures, timeouts and expired quotes

The agent wallet holds no tokens of its own on the payment network. Then
`returnFunds` reverts if the payment already went out, so money cannot be both
paid and returned.

1. **`payment-failed`** from `query_payment` for the stored `flow_id`: wait
   until `signature_valid_before` has passed. Call `returnFunds`. Mark the
   invoice for the founder. The payer never creates a new order by itself.
2. **Founder retry.** The command `bun run retry <invoiceId>` creates one new
   order. It first checks that the on-chain state is `Approved` and that the
   agent wallet's token balance is zero.
3. **`payment-timeout` or an unclear response:** keep polling the same
   `flow_id`. Never create a second order while the first one may still pay.
   `returnFunds` is allowed only after `signature_valid_before` has passed and
   the agent wallet still holds the released amount. Without this exit, one
   timeout would block every later release.
4. **Expired quote or code `30043` before `finalize_payment` accepted the
   signature:** call `returnFunds`. Call `prepare_payment` again for the same
   order. Call `release` for the new `token_total_raw`. Sign. After two
   renewals, stop and mark the invoice.
5. **After `finalize_payment` accepted a signature:** do not prepare again.
   Poll.
6. **`recordSettlement` reverts with `PayeeNotCredited`** after
   `payment-safe`: retry 3 times at 15 seconds. Then mark the invoice `stuck`
   for the founder. Never record a different hash, and never call
   `returnFunds` for a payment that HSP reports as paid.

## E. Build order changes (`SPEC.md:279-286`)

Add this step before step 1, because of the facts in section A:

0. **Today, 30 November.** Install Foundry. Create the Fly.io app with one
   always-on machine, a dedicated outbound IP and `GET /api/ip`. Send the
   allowlist request to HSP with that IP.

Change step 3 to: **Build the HSP module (C5) and the payer job against
`StandInHsp`**, including the return path and every case in D3.

Change step 6 to start with the smoke payment in B10, then the `estimate_fee`
check in B2, then the redeployment on the payment network.

The other steps stay as written.

## E2. README limits added by the Plan 1 review

The Plan 1 review found two problems. B13 and B14 narrow them in code. The
README states what remains, with the three limits in `CLAUDE.md`.

1. **Settlement check.** With `checkPayee` on, the contract checks only that
   the payee's balance rose by the invoice amount after the release. Other
   income of the payee can satisfy the check. A payee that moves the tokens
   out before the agent records the settlement blocks all later releases,
   until the agent returns the amount from its own wallet. Inside the budget
   the agent chooses the payee, so the check does not protect the budget.
   With `checkPayee` off (the fallback, or a network where HSP does not pay
   `pay_to` directly), settlement is the agent's own report, and the limit is
   one payment at a time, not one payment in total.
2. **Exit.** Backers can withdraw until `start`. The founder must close
   funding and wait for the notice period, and nobody can deposit during it.
   If other backers leave during the notice, a backer who stays can become
   the majority. After `start`, backers cannot withdraw.

## F. Open questions that stay open

These are in `SPEC.md:292-298` and need HSP or the organizers. This document
does not answer them: release speed inside the quote, token decimals, whether a
budget rule or a vote counts as payer approval, a shared IP with a second
`merchant_name`, Permit2 and contract signatures, the 3-minute window, and the
founder stopping. B12 adds two more: the mainnet token address and a source of HSP test
tokens.
