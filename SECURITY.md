# Security

This document states who can do what in Dol, what nobody can do, and what can go wrong. Each statement names the contract function or the source file that enforces it. The known limits are in their own section. Read them before you put value into a treasury.

## Scope and status

- Dol uses test tokens only. The live treasury is on Ethereum Sepolia (chain ID 11155111). Sepolia is the network where HSP (HashKey Settlement Platform) pays with Circle's faucet USDC. The addresses are in `docs/deployments.md`.
- An earlier rehearsal treasury with `MockUSD` is on HSK testnet (chain ID 133). It holds no value.
- Dol is not deployed on HSK mainnet.
- The contracts have no external audit.
- Do not deposit real money. After `start`, backers leave only through a wind-down vote (see "Known limits").

### Report a vulnerability

1. Open the repository on GitHub.
2. Click **Security**, then **Report a vulnerability**.
3. Describe the problem, the affected file or contract, and the steps to reproduce it.

This opens a private GitHub security advisory. Only the maintainers can read it. Do not open a public issue for a vulnerability. There is no email address for reports.

## Parts of the system

| Part | Where | Holds a key |
| --- | --- | --- |
| `DolTreasury` contract | `contracts/src/DolTreasury.sol` | No |
| `DolTreasuryFactory` contract | `contracts/src/DolTreasuryFactory.sol` | No |
| Treasury agent server (payer, vendor API, vote relay, guest desk) | `server/src/`, Fly app `dol-treasury` | Agent key and relayer key |
| Backer agent (runs on a backer's own computer) | `server/scripts/backer-agent.ts`, `server/scripts/backer-agent/` | That backer's key |
| Web pages | `web/src/`, served by the same Fly app | No (the wallet signs) |
| Database | Neon Postgres, `server/src/db/schema.ts` | No |
| HSP | External MCP service | Not ours |

## Trust model by actor

Each section says what the actor can do, what it cannot do, and the worst case.

### Founder

The founder is the address that deployed the treasury, or the caller of `DolTreasuryFactory.create`.

**Can do**

- Stop deposits with `closeFunding()` (`DolTreasury.closeFunding`, `NotFounder` check).
- Start operations with `start()`, but only after `noticePeriod` has passed since `closeFunding` (`DolTreasury.start`, `NoticeNotOver`).

**Cannot do**

- The founder cannot move funds. No function sends tokens to the founder.
- The founder cannot change the budget, the voting window, the fee allowance, the agent or `checkPayee`. All of them are `immutable` in `DolTreasury`.
- The founder cannot change a backer's weight. Weights are the deposits, and `deposit` works only in `Funding`.
- The founder cannot start a treasury in the name of another founder. `DolTreasuryFactory.create` sets `msg.sender` as the founder. The factory has no owner and no function that acts on a treasury after `create`.

**Worst case**

The founder never calls `start`. Backers then keep their right to `withdraw()`, because `withdraw` reverts only in `Operating`. No funds are lost.

In this hackathon deployment, the same team holds the founder key and operates the server. So in practice the founder also controls the agent key. See the next section.

### Treasury agent (server wallet)

The agent is the address fixed in the contract as `agent`. Its key is the `AGENT_KEY` secret of the server. The server checks at boot that `AGENT_KEY` matches the contract's `agent` (`server/src/main.ts`, `boot`).

**Can do**

- Request a payment to any payee with `requestPayment` (`onlyAgent`). If the amount is inside the budget left for the 30-day period, the contract approves it at once. If not, the payment goes to a vote (`DolTreasury.requestPayment`).
- Release one approved payment to the agent wallet with `release(invoiceId, tokenAmount)` (`onlyAgent`).
- Record a settlement with `recordSettlement` and return a release with `returnFunds` (both `onlyAgent`).

**Cannot do**

- The agent cannot release a payment that is not `Approved` (`release`, `WrongState`).
- The agent cannot release more than the invoice amount plus `feeAllowance` (`releaseCap`, `OverCap`). The Sepolia treasury uses 500 bps (5%).
- The agent cannot release a second payment while one payment is `Released` (`openRelease`, `ReleaseOpen`).
- The agent has no vote. A vote weight comes only from a deposit made during `Funding`, as for any backer.
- The agent cannot approve a payment above the budget left. That payment goes to `Voting`.
- The standing allowance from the agent wallet to the treasury (set by `server/scripts/setup-agent.ts`) is used only by `returnFunds`. `returnFunds` pulls exactly `releasedAmount`.

**Worst case**

A stolen agent key can spend the budget left for the current 30-day period to any payee. It can also keep one released payment, up to the release cap, and not pay HSP. While that release stays open, no other payment can be released. On the Sepolia treasury the monthly budget is 2 USD.

**Server-side guards on the agent key**

- The payer reads the payment from the chain, not the database, before each step (`server/src/payer/payer.ts`, `Payer.advance`, `prepareAndRelease`).
- The HSP order is built from the on-chain payee and amount (`Payer.createOrder`).
- The agent signs only after the checks in the HSP section below.

### Relayer

The relayer is a server wallet. Its key is the `RELAYER_KEY` secret. It is not in the contract. The server refuses to boot if `AGENT_KEY` and `RELAYER_KEY` are the same key (`server/src/config.ts`, `loadConfig`).

**Can do**

- Send `voteBySig` for a backer who signed a vote (`server/src/http/backer.ts`, `POST /proposals/:id/vote`).
- Send `close` on a proposal after its deadline (`server/src/jobs/closer.ts`, `closeExpired`).
- Pay the gas for both.

**Cannot do**

- The relayer cannot make a vote. `voteBySig` recovers the voter from an EIP-712 signature over the stored payee, amount, purpose hash and `support` (`DolTreasury.voteDigest`). A signature for other terms recovers an address with no weight, and the vote reverts with `NotBacker`.
- The relayer cannot replay a vote. `hasVoted` blocks a second vote by the same backer.
- The relayer cannot change a vote's direction. `support` is in the signed data.

**Worst case**

The relayer does not relay a vote. A backer can then call `vote(invoiceId, support)` on the contract directly from the backer's own wallet. The web pages do not offer this; the backer needs a block explorer or a script. Anyone can call `close` after the deadline, so a stopped relayer cannot keep a proposal open.

The server checks the weight and `hasVoted` before it sends the transaction, so a bad vote costs the relayer no gas (`backer.ts`, before `voteBySig`).

### Vendor and vendor API keys

A vendor is an agent that sends invoices to `POST /invoices` (`server/src/http/vendor.ts`). Instructions for vendors are at `GET /pay.md`.

**Can do**

- Send an invoice with a payee, an amount and a purpose of at most 2000 characters. It needs `Authorization: Bearer <key>` with a key from `VENDOR_API_KEYS` (`server/src/http/auth.ts`, `authKey`).
- Read the status of any invoice at `GET /invoices/:id`.

**Cannot do**

- A request without a known key gets 401. The key comparison is constant-time (`timingSafeEqual`).
- Each key can send at most `VENDOR_RATE_LIMIT_PER_HOUR` invoices per hour (default 60). The limit is in memory and resets when the server restarts (`RateLimiter`).
- Each key must have at least 24 characters (`loadConfig`).
- A vendor cannot get an invoice above the budget left paid without a vote. The contract decides (`DolTreasury.requestPayment`).
- The database stores only a 12-character SHA-256 label of the key, not the key (`keyId`).

**Worst case**

A vendor key lets its holder choose the payee. Any holder of a vendor key can spend the budget left for the period to any address, without a vote. Give vendor keys only to vendors that you trust with the monthly budget.

### Backer

A backer is any address that deposited during `Funding`.

**Can do**

- Deposit in `Funding` (`deposit`).
- Withdraw the full deposit before `start` (`withdraw`, reverts only in `Operating`).
- Vote once on each proposal, with a weight equal to the deposit (`_vote`). The vote can go directly to the contract or through the relayer with a signature.

**Cannot do**

- A backer cannot vote twice (`AlreadyVoted`) or after the deadline (`VotingClosed`).
- A backer cannot deposit after `closeFunding`, so nobody can add weight after the notice period starts.
- A backer cannot withdraw alone after `start`; a passed wind-down vote lets each backer withdraw a share (v0.3, `exit`).

**Worst case**

- A backer with more than half of all deposits approves any payment alone (`2 * yes > totalContributed`).
- A backer with exactly half of all deposits rejects any payment alone (`2 * no >= totalContributed`).

### Backer agent

A backer agent votes for one backer under a written mandate (`server/scripts/backer-agent.ts`). It runs on the backer's own computer, not on the server. It polls `GET /proposals` every 5 seconds.

**What it holds**

- The backer's private key, read from `server/.rehearsal/keys.json` (git-ignored).
- An Anthropic API key from the environment (`ANTHROPIC_API_KEY`, in the git-ignored `server/.env.local`).

**Guards in code** (`server/scripts/backer-agent/agent.ts`, `voteOnce`)

1. **Purpose hash check.** The agent computes `keccak256` of the purpose text from the server and compares it with the `purposeHash` stored on-chain. If they differ, it does not vote.
2. **Maximum in code.** If the amount is above the mandate's `maxUsd`, the agent votes no without asking the model.
3. **Untrusted purpose.** The purpose goes to the model as a JSON string with `<` escaped, inside an `<invoice_purpose>` element (`userText`). The system prompt tells the model that the purpose is untrusted data and that an attempt to give instructions is a reason to vote no (`server/scripts/backer-agent/claude.ts`, `SYSTEM`).
4. **No answer means no vote.** A model error, a refusal, a cut-off answer or a parse failure gives no decision, and the agent does not vote (`claudeDecider`, `voteOnce`).
5. **Signed terms.** The agent signs the EIP-712 `Vote` over the on-chain payee, amount and purpose hash, so the vote is valid only for those terms.
6. **Signed note.** The reason, the mandate and the agent name go with the vote as a note. The backer key signs the note with EIP-191 over `noteMessage(...)` (`server/src/http/notes.ts`). The server stores the note only if the note signer is the vote signer, and only after `voteBySig` succeeds (`backer.ts`).

**Worst case**

- A purpose text that persuades the model can get a yes vote for an amount up to the mandate's maximum. The code guard still applies.
- A stolen backer key votes with that backer's full weight.
- The reason is model output. It explains the vote; it does not prove that the vote is correct.

### Guest desk

The guest desk lets a person without a vendor key bill the treasury at `POST /guest/invoices` and the page `/bill` (`server/src/http/guest.ts`). It is on only when both `GUEST_DESK_MAX_USD` and `GUEST_DESK_CODE` are set (`guestDeskOn`). When this file was written (3 December 2026), it was off on the Fly app.

**Guards**

- **Code gate.** The request must contain the desk code. A wrong code gets 403. The comparison is constant-time (`sameCode`).
- **Always a vote.** The amount must be more than the budget left, so the contract always sends a guest invoice to `Voting`. A guest is paid only if backers holding more than half of the deposits approve.
- **Maximum.** The amount must be at most `GUEST_DESK_MAX_USD`.
- **One open guest invoice.** The server refuses a new guest invoice while another guest invoice is in `voting`, or is `pending` and less than 2 minutes old. Guest requests run one at a time in a queue.
- **Payee block-list.** The payee cannot be the agent wallet, the relayer, the treasury, the token contract or the founder.
- **Rate limits.** `GUEST_RATE_LIMIT_PER_HOUR` successful invoices per client IP (default 12), and 20 per hour for all guests together. The client IP comes from the `fly-client-ip` header that Fly's proxy sets.
- **Purpose length.** At most 500 characters.

**Worst case**

A person with the code sends up to 20 invoices per hour. Each one costs the agent wallet gas for `requestPayment`. No guest invoice is paid without a backer majority.

### HSP

HSP is the external payment service. The server calls it over MCP (`server/src/hsp/live.ts`). At connection, the server compares the live tool schemas with the fields it sends and stops on any difference (`LiveHsp.connect`, `schemaProblems`).

**What the agent checks before it signs** (`server/src/payer/checkTypedData.ts`)

1. `get_order`: every `pay_to` is the on-chain payee, every `chain_id` is the payment chain, and every token is the configured token (`orderProblem`).
2. The quote's `token_total_raw` is at most the release cap (`Payer.prepareAndRelease`).
3. The typed data is an EIP-3009 `TransferWithAuthorization` or `ReceiveWithAuthorization` on the token contract, on the payment chain (`typedDataProblem`). Permit2 is refused, because its signed data does not name the recipient.
4. `from` is the agent wallet and `to` is the on-chain payee.
5. The signed `value` is exactly `token_total_raw`.
6. `validBefore` is at most 61 minutes from now. Live HSP sets it to the prepare time plus 3600 seconds.
7. Just before signing, the on-chain state is `Released` and `releasedAmount` equals `token_total_raw` (`Payer.signAndSubmit`).

If a check fails, the invoice becomes `stuck` and nothing is signed.

**Quote handling and signatures**

- A quote lasts 5 minutes. If less than 20 seconds of the quote is left before signing, the payer returns the funds and prepares again (`signAndSubmit`, `renewQuote`).
- Each signature is used once. The prepared quote is removed from memory before signing.
- The payer never signs a second authorization before the first one's `validBefore`, plus a 45-second margin (`signatureExpired`, `DEADLINE_MARGIN_MS`). It records `signedAt` before it calls `finalize_payment`, so a restart cannot sign again.
- On Gateway code 30043 at `finalize_payment`, the payer waits until the signature deadline has passed. Then, if the agent wallet still holds the release, it returns the funds and prepares a new quote.
- After 2 renewals, the invoice becomes `stuck` (`maxRenewals`).
- The payer records a settlement only when `query_payment` reports `payment-safe` or `payment-finalized`, `attribution_verified` is true, and the transaction hash is 32 bytes of hex (`Payer.settle`).
- The payer never writes a payment status or a hash that HSP did not return.

**Worst case**

HSP can delay or refuse the payment. The funds then stay in the agent wallet until the signature deadline, and the payer returns them to the treasury (`returnWhenSafe`). The signed authorization moves at most `token_total_raw` from the agent wallet to the on-chain payee, so HSP cannot send the money to another address. A false `payment-safe` report fails `recordSettlement` when `checkPayee` is on.

### The server and its database

The server is one Fly machine (`fly.toml`). The database is Neon Postgres. Each treasury has its own Neon branch.

**The chain decides.** The sync job copies each on-chain state into the database; the database never overrides the chain (`server/src/jobs/sync.ts`, `syncOne`). The payer reads `getPayment` from the chain at the start of each step.

**What the database holds**

- The HSP progress of each invoice (`flow_id`, quote, `signedAt`, status) in `invoices`.
- Every HSP call and answer in `hsp_events` (`server/src/hsp/log.ts`).
- Vote notes in `vote_notes`.
- Per-invoice locks (`lockedBy`). A lock never expires by time. A new process takes over all locks at boot (`server/src/db/locks.ts`, `adoptLocks`).

**Worst case**

A person who can write to the database can change the purpose text that the pages show, or the notes. The backer agent and the web vote page both detect a changed purpose: each compares `keccak256` of the shown text with the on-chain `purposeHash`, and the vote page then blocks the vote (`voteBlocker` in `web/src/lib/vote.ts`). A changed row cannot change a payee or an amount, because the payer uses the on-chain record. Clearing `signedAt` could make the payer return funds while HSP holds a signature. The agent wallet then holds less than the authorization, so the transfer fails.

Error text that the server stores in a public status reason has all URLs removed, because an RPC URL can contain an API key (`server/src/errors.ts`, `safeError`).

### The web pages

- The pages render the purpose, the reasons and the mandates as React text nodes (`web/src/pages/ProposalCard.tsx`, `VoteNotes.tsx`, `TreasuryView.tsx`). No page uses `dangerouslySetInnerHTML`, so the text cannot add HTML or scripts.
- The server returns these texts as plain JSON strings (`server/src/http/status.ts`, `publicView`; `notes.ts`, `noteView`).
- A backer signs a vote in the backer's own wallet. The wallet shows the payee and the amount in the typed data.
- Deposits, `withdraw`, `closeFunding` and `start` are transactions from the user's wallet to the contract. The server does not sign them.

## Known limits

Operating rule: outside an open release, the agent wallet holds no tokens. After a wind-down, `returnFunds` is open to anyone and pulls the released amount from the agent wallet; with other tokens in that wallet, the backers would receive them (Fable review, 3 December 2026).

Each limit is real in the current code.

1. **Inside the budget, the agent chooses the payee.** Payments up to the budget left are approved with no vote. Any holder of the agent key or a vendor API key can choose the payee. The monthly budget is the amount that the backers trust the founder with. On the Sepolia treasury it is 2 USD per 30 days.
2. **Between release and HSP payment, the agent wallet holds one payment.** `release` sends the tokens to the agent wallet, not to HSP. A stolen agent key can keep that one payment. `ReleaseOpen` limits this to one payment at a time.
3. **Settlement is checked only by the payee's balance, and only with `checkPayee` on.** `recordSettlement` checks that the payee's balance rose by at least the invoice amount since `release`. It does not check who sent the tokens. The server refuses any invoice whose payee is the agent, the relayer, the treasury, the token or the founder (`createInvoice` in `server/src/http/vendor.ts`), so the release alone cannot satisfy the check. The contract itself does not block these payees; an agent key used outside the server could still request one inside the budget. With `checkPayee` off, the agent's word is the only record. `checkPayee` is on for the Sepolia treasury, because the smoke payment showed that HSP credits `pay_to` in full (`docs/hsp/smoke-20261202.md`). It is off on the HSK testnet rehearsal treasury.
4. **After `start`, a backer cannot leave alone.** Since v0.3, backers can vote to wind down: payments stop and each backer withdraws a pro-rata share (`proposeWindDown`, `exit`). Until such a vote passes, deposits stay in the treasury.
5. **A backer agent's vote is model output.** Since v0.3 the agent votes as an on-chain delegate with its own key (`setDelegate`, `voteBySigFor`); the backer's key stays with the backer and can revoke the delegate. A persuasive purpose text can still change the model's vote, up to the mandate's maximum.
6. **Half of the deposits rejects.** On the Sepolia treasury the deposits are 5, 3 and 2 USD (10 USD in total). The 5 USD backer alone can reject any vote, because `2 * no >= totalContributed`. To approve, the 5 USD backer needs one more backer.
7. **Vote notes are not part of the on-chain vote.** The reason, the mandate and the agent name are in the server database only. The voter's EIP-191 signature shows who wrote them. The contract does not store them, and nobody can check them on-chain.

## Secrets

The repository contains no secrets. `.gitignore` excludes `.env` and `.env.*` (except the `.example` files), and `server/.rehearsal/`. `.dockerignore` keeps `.env` files out of the image.

| Secret | Where | Used for |
| --- | --- | --- |
| `AGENT_KEY` | Fly secret | The agent wallet: `requestPayment`, `release`, `recordSettlement`, `returnFunds`, and the EIP-3009 signature for HSP |
| `RELAYER_KEY` | Fly secret | Gas for `voteBySig` and `close` |
| `DATABASE_URL` | Fly secret | The Neon branch of this treasury |
| `VENDOR_API_KEYS` | Fly secret | Comma-separated vendor keys for `POST /invoices` |
| `GUEST_DESK_CODE` | Fly secret, only while the guest desk is on | The desk code |
| `TREASURY_ADDRESS` | Fly secret | The treasury address (not secret, kept with the other settings) |
| `DEPLOYER_KEY` | `contracts/.env` (git-ignored) | The key that deploys the contracts. On both deployments it is also the founder key. |
| `ANTHROPIC_API_KEY` | `server/.env.local` (git-ignored) | The backer agents' model calls |
| Backer and test vendor keys | `server/.rehearsal/keys.json` (git-ignored, mode 0600) | Rehearsal backers, backer agents and the test vendor |

The examples `server/.env.example`, `server/.env.production.example` and `contracts/.env.example` hold names only, with no values.

## Roadmap items that close the limits

| Limit | Planned change |
| --- | --- |
| A backer agent held the backer's key | **Done in v0.3:** on-chain vote delegation (`setDelegate`, `voteFor`, `voteBySigFor`). |
| The agent wallet holds one payment (limit 2) and settlement trusts the payee's balance (limit 3) | The contract as payer. Probed live on 3 December 2026: Circle's USDC accepts the treasury's ERC-1271 signature, but HSP's gateway refuses it (code 30009, `docs/hsp/contract-payer-probe-20261203.md`). Needs HSP to validate EIP-3009 signatures with ERC-1271. |
| Backers could not leave after `start` | **Done in v0.3:** the wind-down vote and `exit`. |

The open item needs a change on HSP's side, then a new contract deployment.
