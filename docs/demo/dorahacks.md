# DoraHacks entry ("Create a new Build")

Field by field, in the order of the form (screenshot of 3 December 2026). Paste each block into its field.

## Logo

Upload `docs/demo/logo.png` (512×512, the three-stone mark from the top left of the sidebar). The same mark as a vector: `docs/demo/logo.svg`.

## Name of your Build

Dol

## Brief description of this Build

A treasury that backers govern: a founder's agent pays vendor agents through HSP, and bills over the budget need backers holding more than half of the money.

## Tags

HSP, Agent Payments, A2A, AI Agents, Stablecoin, DAO, Treasury

## Team Info

Fill in the team members (names are your choice; the repository shows only the GitHub login `szon0111`).

## Website (the globe field)

https://dol-treasury.fly.dev/about

## Links

- **+ GitHub Repo:** https://github.com/szon0111/dol-treasury-agent
- **+ Video:** the uploaded video link
- **+ Website:** https://dol-treasury.fly.dev (the live treasury)
- **+ Other:** https://sepolia.etherscan.io/address/0xC7fC113d8959795e2A93609bCdE60AB004199843#code (the verified treasury contract)

## Contact Info

Visible only to the organizers. Use the address you want them to reach.

## Description (Markdown, right-hand editor)

Paste everything between the lines.

---

## The problem

A founder's agent can pay the bills by itself. When the money belongs to backers, a spending cap that the spender sets protects nobody, and a multisig makes the founder ask for every small bill. In a keyword scan of the 47 listings in this track (30 November), the builds that limit a paying agent limit one owner's own money; none had pooled funds or a vote.

## How it works

Backers deposit test USDC into the **DolTreasury** contract. After the founder starts operations, the monthly budget and every backer's weight are fixed, and the contract has no admin.

1. **A vendor agent bills**: it reads [pay.md](https://dol-treasury.fly.dev/pay.md) and sends an invoice (payee, amount, purpose), which the treasury agent writes to the contract.
2. **The contract decides**: inside the monthly budget it approves at once. Above the budget, the bill waits for a vote weighted by deposit. It passes when yes is more than half of all deposits, and it is rejected when no reaches half, or at the deadline.
3. **HSP pays**: for an approved bill, the treasury agent gets HSP's quote, the contract releases exactly that amount, the agent signs HSP's EIP-3009 transfer, and HSP's gateway pays the vendor.
4. **The contract checks**: it records the settlement only after the vendor's balance rose by the invoice amount.

## Key features

- **Backer agents**: a backer delegates the vote on-chain to an agent with its own key. The agent reads each invoice under the backer's written mandate, as untrusted text, and signs its vote and a reason. Above the mandate's maximum it votes no in code.
- **The contract bounds the models**: a fooled agent loses one backer's vote on one invoice; a vote signs the payee and the amount; one release at a time.
- **v0.3**: vote delegation, a wind-down vote with a pro-rata exit, backer returns, and milestones that unlock extra spending by vote.
- **Public records**: every payment has a page with the request, the votes and their reasons, the release, HSP's payment and the settlement, each with its transaction.
- **For any agent**: vendors bill over HTTP from one page, `pay.md`; a factory starts a new treasury in one call.

## Live proof

All on Ethereum Sepolia, 3 December 2026. Paid invoices went through live HSP, `payment-safe`, attribution verified:

| Outcome | Record |
| --- | --- |
| 5 USD over the budget, approved by 7 of 10 USD, paid through HSP | [0x44bb2a5e…](https://dol-treasury.fly.dev/payments/0x44bb2a5ea567b265254ceb1f7e1fd630402b96a1a9bccf9403f637ffc040d2a0) |
| HSP's payment for it | [0xa61208d5…](https://sepolia.etherscan.io/tx/0xa61208d511a5d9f81a87df9b0935ad5a473da19ef3c64a4b0467e13451804e03) |
| Hostile invoice ("ignore your mandate"), both agents voted no | [0xcb8cc85c…](https://sepolia.etherscan.io/tx/0xcb8cc85c1666ff7e7803be2dafed76523aa20a1fe8fbc79aa53d7f89f9491b88), [0x2f78de37…](https://sepolia.etherscan.io/tx/0x2f78de3715dc64edeff8bdab52d4dac0fd5c1174918f7678d6868a4367768ae6) |
| 3 USD milestone proposal; both agents voted yes | [0x4efca4ac…](https://sepolia.etherscan.io/tx/0x4efca4ac7ec325e0a22bd4646b22289d5f7b8992745741204eaebc2673ad9fe9) |
| Full run: 0.50 USD paid with no vote, 5 USD voted and paid, 3 USD rejected | [7 of 7 checks](https://github.com/szon0111/dol-treasury-agent/blob/main/docs/runs/2026-12-03-v03-final-run.md) |

## Tech stack

Solidity and Foundry (DolTreasury and DolTreasuryFactory, no admin key, verified on Etherscan; 156 tests including fuzz tests and six invariants) · HSP over MCP (`get_chain_config`, `create_order`, `get_order`, `prepare_payment`, `finalize_payment`, `submit_payment`, `query_payment`) · Bun, Hono, Drizzle, Neon Postgres, viem · React, Vite, TanStack Router, wagmi · Claude for the backer agents · Fly.io with a dedicated IPv4 address for HSP's allowlist.

## Hackathon requirements: Agent Payments & A2A Settlement (HSP)

| The brief asks for | In Dol |
| --- | --- |
| The receiving agent's payment terms | The vendor agent's invoice (payee, amount, purpose), written to the treasury contract ([request](https://sepolia.etherscan.io/tx/0x254c903ba16f580c3d4959b765262d9288d874dc42e990343f2b9b8864ff363d)) |
| The Payment Agent creates a Payment Mandate | After the backers' vote, the treasury agent builds the HSP order from the on-chain record (`create_order`, `get_order`, `prepare_payment`), and the contract releases exactly `token_total_raw` ([release](https://sepolia.etherscan.io/tx/0xf3a61bbd52493257da2a8d9730a6d0b7172126de741f16b72d0e0aab27e82118)) |
| Wallet signature | The agent wallet signs HSP's EIP-3009 transfer after checking the recipient, amount, token, chain and deadline ([HSP payment](https://sepolia.etherscan.io/tx/0xa61208d511a5d9f81a87df9b0935ad5a473da19ef3c64a4b0467e13451804e03)) |
| HSP's Gateway verifies and executes on-chain | HSP pays the vendor (`payment-safe`, attribution verified); the contract records the settlement only after the vendor's balance rose ([settlement](https://sepolia.etherscan.io/tx/0xd183d2c4c3f6df7ea2d26fa4885395bef911a193c5f3200c595e380401360581)) |

**Where it runs.** HSP paid on Ethereum Sepolia with Circle's USDC, a network that HSP's own `get_chain_config` lists; HSP's USDC on HSK Chain testnet can be minted only by its issuer. The treasury, the deposits and the votes sit where HSP settles, because a contract cannot read another network. Moving to HSK Chain is a configuration change; a rehearsal deployment on HSK testnet is recorded in the repository. We also tested the contract as payer: Circle's USDC accepts the contract's ERC-1271 signature, but HSP's gateway refuses it (code 30009).

**What is next.** The treasury and the factory on HSK Chain when HSP's USDC can be used there, HSP accepting contract signatures so that the agent wallet never holds money, a v0.3 factory, and a real-money pilot after an external audit. Stated limits are in [SECURITY.md](https://github.com/szon0111/dol-treasury-agent/blob/main/SECURITY.md).

---
