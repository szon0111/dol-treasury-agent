# Changelog

All notable changes to Dol. Versions follow [Semantic Versioning](https://semver.org/).

## 0.3.0 — 3 December 2026

### Added
- Vote delegation: a backer names a delegate (such as an agent with its own key) that votes with the backer's weight; revocable. Backer agents now vote as delegates and never hold the backer's key.
- Wind-down: a weighted backer vote that stops all payments; each backer then withdraws a pro-rata share.
- Backer returns: anyone pays returns in; each backer claims a share by deposit. Returns are never spendable.
- Milestones: the founder asks for extra spending with a text; the backers vote; a passed milestone adds one-time budget.
- Overview page, payment record per invoice, `/status` and a status line; spinners while an action waits for the wallet or the chain.

### Deployed
- Ethereum Sepolia: `DolTreasury` v0.3 `0xC7fC113d8959795e2A93609bCdE60AB004199843`, verified. Final run 7 of 7 checks, and the agent segment: `docs/runs/2026-12-03-v03-final-run.md`.

### Probed
- Contract as payer: Circle's USDC accepts an ERC-1271 signature; HSP's gateway refuses it (code 30009). See `docs/hsp/contract-payer-probe-20261203.md`.

## 0.2.0 — 3 December 2026

First public release, built for the HSK Chain Horizon Hackathon (Agent Payments & A2A Settlement, HSP).

### Added
- `DolTreasury`: backers deposit during a funding phase; after `start`, payments inside a monthly budget are approved at once and larger ones need backers holding more than half of the deposits. One release at a time, capped at the invoice amount plus a fee allowance; `returnFunds`; `checkPayee` settlement check; signed votes (`voteBySig`).
- `DolTreasuryFactory`: start a treasury with one call; the caller becomes the founder.
- Treasury agent server: vendor invoices (`/pay.md`), the payer job (order, prepare, release, sign, finalize, submit, query, record), the vote relay, crash recovery that never starts a second payment.
- Live HSP integration (MCP over Streamable HTTP): checks HSP's order and the EIP-3009 recipient, amount and deadline before signing.
- Backer agents: a backer leaves a written mandate; the agent checks the purpose against the on-chain hash, applies a maximum amount in code, asks Claude for a vote and a reason, and signs both.
- Guest invoice desk (`/bill`, code-gated): anyone can bill the treasury, always into a vote.
- Web pages: treasury ledger, votes with signed reasons, bill page; explorer links and HSP attribution.

### Deployed
- Ethereum Sepolia: `DolTreasury` `0x76305ea38D7527F631F0eC42A2c96f6834876D90` and `DolTreasuryFactory` `0x4ca4e37Bc5E37d802F8672f8AaBD22F1a9798215`, both verified. See `docs/deployments.md`.

### Known limits
See `SECURITY.md`.
