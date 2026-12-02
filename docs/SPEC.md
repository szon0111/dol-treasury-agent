# Dol treasury agent: hackathon spec

Nov 27, 2026 · @Tom

> **Status, 3 December 2026.** This is the design spec the build started from. What differs in the shipped system:
> the treasury runs on **Ethereum Sepolia**, where HSP settles with Circle's test USDC (HSK testnet USDC has no faucet);
> live HSP payments run from contract releases; `checkPayee` is on; backers may leave a written mandate with an agent
> that votes for them (signed reasons on the vote page); a code-gated guest desk lets anyone bill the treasury, always
> into a vote; `DolTreasuryFactory` starts a treasury in one call. The contract-as-payer stretch is not built: HSP's
> USDC route is EIP-3009 only. Deployments: `docs/deployments.md`. Build history: `docs/history/`.

The Dol treasury agent pays vendor agents through HSP from a treasury contract that backers fund: payments inside the monthly budget go out at once, and larger ones wait for a backer vote. This is the v0.2 scope, widened on 30 November.

## Scope

v0.2 is done when backers fund a treasury contract, a vendor agent's small invoice is paid through HSP without a vote, and its large invoice is paid only after backers holding most of the money vote yes.

**What v0.2 adds to v0.1**

| Addition | What changes | Why it matters |
| --- | --- | --- |
| The contract holds the money | Funds sit in the treasury contract, not in a wallet the server controls | The agent can reach only approved payments, one release at a time |
| Release per payment | On approval the contract releases that payment's amount to the agent, which pays it through HSP at once | Custody and payment stay linked without relying on anything unknown about HSP |
| Backers fund it | Anyone can deposit during a funding phase and becomes a backer | Voters are the people whose money it is |
| Weighted votes | A backer's vote counts in proportion to their deposit | The Dol rule: capital decides on large spending |

**Stretch goal**

The treasury contract pays through HSP itself, with no agent wallet in between. Its signature would be valid only for an approved payment. This needs HSP to offer the Permit2 route for its test token and to accept a contract's signature. HSP's guide describes a 65-byte wallet signature, so it may not. Test for one hour once HSP is connected, then decide.

**Still out of scope**

- Backers withdrawing after `start`. Backers can withdraw until `start`; after it, deposits stay in the treasury until spent. This is acceptable with test tokens and must be fixed before real money.
- Changing the budget, or adding backers after funding closes.
- Quorums, delegation and decision markets.
- Milestones, cards, backer returns and the rest of the Dol plan.
- More than one treasury per deployment.

**Fallback**

If the treasury contract is not working on the payment network by Wednesday 2 December at noon, fall back to v0.1: a server-held wallet that signs only what the contract has approved. The vote and budget logic is the same in both.

**Terms used here**

| Term | Meaning |
| --- | --- |
| Founder | The person whose agent spends from the treasury |
| Agent wallet | The wallet the treasury agent pays from. It holds funds only between a release and the HSP payment |
| Backer | An address that deposited during the funding phase |
| Vendor | The agent that sends an invoice, and the address that gets paid |
| Period | 30 days. The budget resets at the start of each one |
| Voting window | Time backers have to vote. Default 48 hours; 3 minutes in the demo |

## Payment flow

Every payment passes through the treasury contract twice: once for approval and once for the money. The vote step happens only when the amount is over the monthly budget.

&#91;embedded content: payment sequence · 4 parties, 10 messages\]

Read top to bottom. An invoice inside the budget skips the fourth and fifth arrows. The backers are not a column of their own: their deposits and votes arrive at the treasury contract from the treasury page. The agent asks HSP for a quote first, because the release must match the exact token amount HSP will move.

## Treasury contract

`DolTreasury` holds the backers' money, the budget rule, the votes and the record of every payment. It replaces v0.1's `DolPolicy`, which held everything except the money.

It is deployed on the network HSP pays on, because it must hold the token HSP moves. A second copy goes on HSK mainnet for the demo rule; that copy holds no live funds during the hackathon.

### Phases

`Funding` → `Closing` → `Operating`. Deposits are accepted only in `Funding`. The founder calls `closeFunding` to stop deposits, and can call `start` only after `noticePeriod` has passed. Until `start`, any backer can withdraw their full deposit, so nobody can add a last-minute majority that the other backers cannot leave. `start` fixes every backer's weight for good.

### Stored state

- `token`: the stablecoin the treasury holds. Amounts are in its units, treated as 1 to 1 with USD.
- `founder` and `agent`: the address that may start operations, and the agent wallet that requests and receives releases.
- `contributions` and `totalContributed`: each backer's deposit and the sum.
- `monthlyBudget`, `periodStart`, `spentThisPeriod`. The period is 30 days and rolls forward on the first request after it ends.
- `votingWindow` and `feeAllowance`: seconds, and the most a release may exceed the invoice amount to cover HSP's fee. Default 5%.
- `noticePeriod` and `closedAt`: the seconds between `closeFunding` and the earliest `start` (demo: 60), and when funding closed.
- `checkPayee`: fixed at deployment. When true, `recordSettlement` needs the payee's token balance to have risen by the invoice amount since `release`. It is true only on a network where HSP credits `pay_to` directly and in full.
- `payments`: one record per request.

### Payment states

`Approved` (inside the budget) or `Voting` → `Approved` or `Rejected`; then `Approved` → `Released` → `Paid`.

### Functions

| Function | Caller | Effect |
| --- | --- | --- |
| `deposit(amount)` | Anyone, in `Funding` | Pulls the token from the caller and adds to their contribution |
| `withdraw()` | Backer, before `start` | Returns the caller's full deposit and lowers `totalContributed` |
| `closeFunding()` | Founder, in `Funding` | Stops deposits and sets `Closing` |
| `start()` | Founder, in `Closing` | After `noticePeriod`: fixes the weights and begins the first budget period |
| `requestPayment(invoiceId, payee, amount, purposeHash)` | Agent | Within budget: adds to spent, sets `Approved`. Otherwise sets `Voting` with a deadline |
| `vote(invoiceId, support)` | Backer | Adds the backer's contribution to the yes or no tally. `Approved` when yes exceeds half of `totalContributed`; `Rejected` when no reaches half |
| `voteBySig(invoiceId, support, signature)` | Anyone | Same as `vote`, with the backer's EIP-712 signature, so a relayer can pay the network fee |
| `close(invoiceId)` | Anyone, after the deadline | Sets `Rejected` if still `Voting` |
| `release(invoiceId, tokenAmount)` | Agent | From `Approved` only. Sends `tokenAmount` to the agent wallet and sets `Released`. `tokenAmount` may not exceed the invoice amount plus `feeAllowance` |
| `recordSettlement(invoiceId, txHash)` | Agent | From `Released` only. Stores the payment's transaction hash and sets `Paid`. With `checkPayee` on, it reverts unless the payee's balance has risen by the invoice amount since `release` |
| `returnFunds(invoiceId)` | Agent | From `Released` only. Pulls the released amount back and sets `Approved`, for a payment that failed or timed out |
| `budgetLeft()`, `weightOf(backer)` | Anyone (view) | Remaining budget this period; a backer's voting weight |

### Events

`Deposited(backer, amount)`, `Withdrawn(backer, amount)`, `FundingClosed(startableAt)`, `Started(totalContributed)`, `Requested(invoiceId, payee, amount, needsVote)`, `Voted(invoiceId, backer, support, weight)`, `Approved(invoiceId)`, `Rejected(invoiceId)`, `Released(invoiceId, tokenAmount)`, `Paid(invoiceId, txHash)`, `Returned(invoiceId)`.

### Rules

- **The budget is trusted spending.** Inside the monthly budget the agent chooses the payee, and nothing stops it from paying itself. That is the design: backers cap routine spending before funding closes and vote on everything above it. The README says this plainly.
- **The agent wallet gives the treasury a standing allowance** at setup, so `returnFunds` can pull a release back.

* **One release at a time.** `release` is refused while any other payment is in `Released`. The agent wallet never holds more than one release at a time.
* **The agent cannot choose the amount.** A release is capped by the approved invoice amount plus the fee allowance.
* **The contract cannot force the agent to pay the vendor.** Between `release` and the HSP payment, the agent wallet holds that one amount. A dishonest or broken agent could keep it. No further release is possible until it is settled or returned. With `checkPayee` on, `recordSettlement` is refused until the payee's balance has risen by the invoice amount since `release`, so the loss on voted payments is limited to one payment. With `checkPayee` off, settlement is the agent's own report, and a dishonest agent could take each approved payment in turn. The stretch goal removes this gap.
* An `invoiceId` can be requested once. A backer cannot change a vote.
* Voted payments do not count against the monthly budget. The budget is for routine spending only.
* A release is refused if the treasury's balance is too low.
* Token transfers use OpenZeppelin's `SafeERC20`.
* No admin functions. The budget and the backer weights cannot be changed after `start`.
* Solidity 0.8.24 or later, built and tested with Foundry. Constructor arguments: token, founder, agent, monthly budget, voting window, fee allowance, notice period, payee check.

## Treasury agent server

The server is the founder's agent: it receives invoices, asks the contract, and pays through HSP when the contract says yes.

### Stack

The same as Agent Knock: Bun and Hono on Fly.io with a dedicated outbound IP, Neon Postgres with Drizzle, viem, and the shared HSP module. The vote page is a React and Vite page served by the same app.

### Endpoints for vendors

| Endpoint | Purpose |
| --- | --- |
| `GET /pay.md` | Instructions a vendor agent can read and follow |
| `POST /invoices` | Body: payee address, amount in USD, purpose text. Calls `requestPayment`. Returns the invoice ID and whether it was approved or sent to a vote |
| `GET /invoices/:id` | Status: voting, approved, rejected, paying, paid, with the payment transaction hash once paid |

### Endpoints for backers and the founder

| Endpoint | Purpose |
| --- | --- |
| `GET /treasury` | Monthly budget, spent this period, wallet balance, recent payments |
| `GET /proposals` | Invoices waiting for a vote, with tallies and deadlines |
| `POST /proposals/:id/vote` | Body: support, signature. Relays the backer's signed vote through `voteBySig` |
| `GET /api/ip` | Shows the server's outbound IP, for the HSP allowlist request |

### Stored data

One `invoices` table: invoice ID, payee, amount, purpose text, purpose hash, contract state, HSP `flow_id` and `payment_request_id`, HSP status, payment transaction hash, created time. The shared `hsp_events` table logs every HSP call.

### Background jobs

- **Payer.** Watches the contract's `Approved` events. For each one it creates the HSP order and prepares the payment, calls `release` for the exact token amount HSP quoted, signs with the agent wallet, submits, and calls `recordSettlement` once HSP reports the payment on-chain. If the payment fails or the quote cannot be renewed, it calls `returnFunds`.
- **Closer.** Calls `close` on proposals past their deadline.

### Safeguards

- **The contract is the gate.** The agent wallet is empty until `release` succeeds, so there is nothing to pay with unless the contract has approved.
- **One payment per invoice.** The payer holds a database lock on the invoice and stores `flow_id` before calling `release`, so a crash cannot cause a second payment. On restart it resumes the same HSP payment or returns the funds.
- **Amount and payee come from the contract.** The HSP order is built from the on-chain record, not from the vendor's original request.
- **Release and quote are tied.** `release` is called only after `prepare_payment` returns, for exactly `token_total_raw`, and the payment is signed inside the same 5-minute quote.
- **Purpose text is data.** It is shown to backers as plain text and never run as an instruction.
- **Keys.** The agent wallet key lives only in Fly.io secrets. It can request, release one approved payment at a time, and record.

### How backers fund and vote in the demo

Three backers each connect a wallet on the treasury page and deposit test tokens: 50, 30 and 20 USD. The founder starts operations. When a proposal opens, each backer taps approve or reject and signs; the server relays the signed vote and pays the network fee. The 50 USD backer cannot pass a proposal alone, because yes must exceed half of the total. Deposits need the backer's own wallet to hold test tokens and a little of the network's fee token.

## HSP integration

Dol uses the same HSP module, tool order, status handling and retry rules as Agent Knock, the team's other HSP entry. Only the differences are listed here.

|  | Agent Knock | Dol treasury agent |
| --- | --- | --- |
| Payer | An outside sender's wallet | The agent wallet, funded by one release from the treasury contract |
| Who signs | The sender, off the server | The server, with the agent wallet, after `release` succeeds |
| `pay_to` | A deposit address under the bond contract | The vendor's own address |
| Cart `contents.id` | Knock ID | Invoice ID |
| Between prepare and sign | Nothing | Call `release` for `token_total_raw` |
| After `payment-safe` | Call `open` on the bond contract | Call `recordSettlement` on the treasury contract |
| Where the contract runs | The network HSP pays on, plus HSK mainnet for terms | The network HSP pays on, plus a copy on HSK mainnet |

Three consequences follow.

- **The treasury, the votes and the payment are on one network.** That is the network `get_chain_config` returns, and it is what makes the release possible. The HSK mainnet copy is identical code with no live funds.
- **The release must land inside the quote.** HSP quotes last 5 minutes. The release transaction has to confirm before the agent signs, so the payer sends it with a fee high enough to confirm within a minute and renews the quote if it does not.
- **The agent wallet needs manual setup.** For `permit2` it must have approved Permit2, and it needs a little of the network's fee token for `release` and `recordSettlement`. HSP's guide says a person does this, not an agent.

HSP's guide also asks for the payer's explicit approval before signing and before submitting. In Dol the approval is the budget rule or the backer vote recorded on-chain. Whether the organizers accept that reading is an open question below.

## Tests and acceptance

### Contract tests (Foundry)

- `deposit` works only in `Funding` and records the right contribution; `closeFunding` and `start` work once and only for the founder; `start` waits for the notice period; `withdraw` returns the full deposit until `start` and never after.
- A request inside the budget is `Approved` at once and reduces `budgetLeft`.
- A request that would exceed the budget goes to `Voting` and leaves `budgetLeft` unchanged.
- With deposits of 50, 30 and 20: the 50 alone does not pass; 50 plus 20 passes; 30 plus 20 voting no rejects.
- A backer cannot vote twice; a non-backer has no weight; a vote after the deadline reverts.
- `voteBySig` accepts a valid backer signature and rejects a replayed or forged one.
- `release` works only from `Approved`, only for the agent, and only up to the amount plus the fee allowance.
- `release` is refused while another payment is in `Released`.
- `recordSettlement` and `returnFunds` work only from `Released`; `returnFunds` restores the treasury's balance and the `Approved` state. With `checkPayee` on, a false settlement cannot free the release slot.
- A rejected or unapproved invoice can never be released.
- The budget resets after 30 days. The same `invoiceId` cannot be requested twice.
- Fuzz test: the treasury's balance plus all released and paid amounts always equals `totalContributed`.

### Server tests

- The payer never signs an HSP payment unless `release` has succeeded for that invoice.
- A crash between `release` and `recordSettlement` resumes the same payment or returns the funds, and never starts a second payment.
- An expired quote after a release leads to a new quote for the same order, or to `returnFunds`.

### End-to-end run on HSP's test network

1. Deploy the treasury with a 20 USD monthly budget and a 3-minute voting window.
2. Three backers deposit 50, 30 and 20 USD of test tokens. The founder starts operations.
3. The sample vendor agent sends a 5 USD invoice. It is released and paid through HSP with no vote, and `budgetLeft` shows 15 USD.
4. The vendor agent sends a 50 USD invoice. It goes to a vote and nothing is released.
5. The 50 and 20 USD backers approve. The amount is released, paid, and recorded as `Paid` with the transaction hash.
6. The vendor agent sends a 30 USD invoice, which is over the 15 USD left in the budget. The 30 and 20 USD backers reject it. Nothing is released.
7. The treasury's balance equals 100 USD less the two payments and their fees.
8. `query_payment` shows `attribution_verified: true` for both payments.

### Submission checklist

- [ ] Public Git repository, separate from Agent Knock, with a README that states the gap between release and payment, the limits of the settlement check, and that backers cannot withdraw after `start`
- [ ] `DolTreasury` deployed and verified on HSK mainnet and on the payment network, both addresses in the README
- [ ] Transaction hashes for the deposits, votes, releases and payments in the README
- [ ] Demo video, under 3 minutes: funding, one automatic payment, one voted payment, one rejection
- [ ] Project details filled in on DoraHacks before Thursday 3 December, 13:00 KST

## Pitch and demo

The judges score completeness, clarity, technical soundness and practical use. The build earns the first and third; this section is for the second and fourth.

### One line

Dol lets a founder's agent pay the bills from backers' money: routine costs go out at once, and large ones wait for the people who funded it.

### How it maps to the track brief

| The brief asks for | In the Dol treasury agent |
| --- | --- |
| The receiving agent's payment terms | The vendor agent's invoice: payee, amount, purpose |
| The Payment Agent creates a Payment Mandate | The treasury agent builds the HSP order and mandate from the on-chain record of that invoice |
| Wallet signature | The agent wallet signs, and can only do so after the contract releases the money |
| HSP's Gateway verifies and executes on-chain | The Gateway pays the vendor; the contract records the transaction |

This table goes at the top of the README, with a transaction hash beside each row.

### Where it stands in the field

On 30 November the hackathon listed 103 builds, 47 of them in this track. Several put spending limits on a paying agent: a budget it cannot exceed, per-payment and daily caps, session keys. In each of those, one owner sets the limits on the owner's own money. A keyword scan of the 47 listings found none with pooled funds or a vote. Only the listings were read, not each repository.

So the demo must spend its time on what the others lack: several people's money in one contract, and a weighted vote in front of a payment.

### Video, under 3 minutes

1. **The problem, 15 seconds.** A founder with backers: fast on small costs, accountable on large ones.
2. **Funding, 30 seconds.** Three backers deposit 50, 30 and 20 USD. The founder closes funding and, after the 60-second notice, starts operations. Show the contract's balance.
3. **A routine payment, 35 seconds.** A vendor agent sends a 5 USD invoice. It is approved, released and paid through HSP with no one touching it. Show the budget drop to 15 USD.
4. **A large payment, 50 seconds.** A 50 USD invoice is held. The 50 USD backer approves and nothing moves. The 20 USD backer approves, and the payment goes out. Show the release and the HSP transaction.
5. **A rejection, 20 seconds.** A 30 USD invoice is voted down. Nothing leaves the contract.
6. **Close, 20 seconds.** The four-row table above, the one known gap, and what comes next.

### Questions a judge will ask

- **How is this different from a spending cap?** A cap is one owner limiting their own agent. Here the money belongs to several backers, the contract holds it, and anything over the budget needs the holders of most of it.
- **Can the agent run off with the money?** Never with money that backers did not approve. Inside the budget the agent chooses the payee, so the monthly budget is trusted. Above it, the agent holds one voted payment at a time, and where the settlement check is on, the contract refuses the next release until that payee's balance has risen by the invoice amount. Removing the agent wallet is the next step.
- **Why not a multisig?** A multisig asks signers to approve every payment. Here routine spending needs no one, and backers are asked only when it matters.
- **Why would backers accept an automatic budget?** They fix its size before funding closes, and founders who must ask permission for every invoice move slowly.
- **Why does the mainnet contract hold no funds?** HSP's hackathon service pays on a test network, and the treasury must hold the token HSP moves. It is the same code, and it moves to HSK mainnet when HSP pays there.

### Also ship

The organizers' Q&A says they value a roadmap, a website and social accounts that show progress.

- [ ] A roadmap in the README: the contract as payer, backer withdrawals after `start` and a wind-down vote, milestone releases, live fundraising
- [ ] A one-page site at dol.money with the pitch line and the video
- [ ] One post on X with the video

## Build order and open questions

### Build order

Dol reuses Agent Knock's Fly.io app pattern, allowlisted IP and HSP module. The contract and the vendor side need no HSP access, so they can start now.

1. **Contract, complete.** `DolTreasury` with the full Foundry test list. Deploy to HSK testnet (chain ID 133).
2. **Vendor endpoints and sample vendor agent.** An invoice reaches the contract and comes back approved or sent to a vote.
3. **Payer job against the HSP stand-in.** Order, prepare, release, sign, submit, record, and the return path.
4. **Treasury page.** Wallet connection, deposit, budget, balance and recent payments.
5. **Vote page and relay.** Signed votes reach the contract through `voteBySig`.
6. **Switch to live HSP.** Redeploy on the network `get_chain_config` returns and run a real payment.
7. **Stretch test, one hour.** Try the contract-as-payer route. Keep it only if HSP accepts it.
8. **Mainnet and video.** Deploy and verify on HSK mainnet, run the end-to-end list, record.

**Cut line.** Wednesday 2 December at noon. If step 6 is not working by then, fall back to v0.1's server-held wallet, which needs no release step.

### Open questions

- [ ] Does a release transaction confirm fast enough on HSP's payment network to fit inside the 5-minute quote, every time?
- [ ] Is the test token 1 to 1 with USD at 6 decimals, as the contract assumes? `get_chain_config` will show the decimals.
- [ ] Do the organizers accept a budget rule or an on-chain vote as the payer's approval that HSP's guide requires before signing?
- [ ] May a second project from the same team use the same allowlisted IP and a different `merchant_name`, or must both entries share one name?
- [ ] Does HSP offer the Permit2 route for its test token, and does it accept a contract's signature? Both decide the stretch goal.
- [ ] Is a 3-minute voting window long enough for a live demo and short enough to hold the room?
- [ ] What should happen to the treasury if the founder stops? Backers cannot withdraw after `start` in v0.2, and a wind-down vote is the obvious next rule.
