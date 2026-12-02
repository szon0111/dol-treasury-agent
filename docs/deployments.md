# Deployments

## HSK testnet (chain ID 133), 30 November 2026

Deployed with `forge script script/Deploy.s.sol --rpc-url hsk_testnet --broadcast` from `contracts/`. Settings checked on-chain with `cast call` after deployment.

| Contract | Address | Deployment transaction | Block |
| --- | --- | --- | --- |
| `MockUSD` (6 decimals, test only) | `0x76305ea38D7527F631F0eC42A2c96f6834876D90` | `0x6e6c15619bc16b9180544da555dc7d2048771b349d53684ff50b3e3daff131a4` | 36423144 |
| `DolTreasury` | `0x04bbA5D893383F899F29b946Db2A34c7Ea8D2e7f` | `0x4430e5f5996b654df246bd4e85510a19e7b1f4a7117e91f0f9bc5cba583ffec8` | 36423145 |

| Setting | Value |
| --- | --- |
| Founder (also the deployer) | `0x04483A4B9144c17985c52a27091ec3e07172c33c` |
| Agent | `0x04B2c5B7182d2875417F7be243e72c6B3B32b796` |
| Relayer (server only; not in the contract) | `0xff104563ae106D6180e99aBbc456d7711030A46A` |
| Monthly budget | 20 USD (`20000000`) |
| Voting window | 180 seconds |
| Fee allowance | 500 bps (5%) |
| Notice period | 60 seconds |
| `checkPayee` | `false` (gap B13: on only after the smoke payment) |
| Phase at deployment | `Funding` |

This is a rehearsal deployment with `MockUSD`. The budget and the weights cannot be reset (gap B12), so each full rehearsal needs a new deployment. The payment-network deployment follows in Plan 4.

## Ethereum Sepolia (chain ID 11155111), payment network, 2 December 2026

HSP's chain-133 USDC has no faucet (Circle FiatToken, minters only), so the payment leg moved to Ethereum Sepolia, which HSP lists in `get_chain_config` with Circle's faucet USDC. The chain-133 deployment above stays as the record. The Sepolia treasury has the same address as the chain-133 MockUSD: the same founder key deployed both with the same transaction count (nonce), on different chains. Live HSP smoke payment: `docs/hsp/smoke-20261202.md`.

| Item | Value |
| --- | --- |
| `DolTreasury` | `0x76305ea38D7527F631F0eC42A2c96f6834876D90`, [verified on Etherscan](https://sepolia.etherscan.io/address/0x76305ea38D7527F631F0eC42A2c96f6834876D90#code) |
| Deployment transaction | `0xa00e4917bd9f1a9e5a2db0d7c3b3ba66ef1e9a7d0bb60a6b3e9761614fa26491` (block 12257032) |
| Token | USDC `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238` (6 decimals, eip3009) |
| Founder (deployer) | `0x04483A4B9144c17985c52a27091ec3e07172c33c` |
| Agent | `0x04B2c5B7182d2875417F7be243e72c6B3B32b796` |
| Relayer | `0xff104563ae106D6180e99aBbc456d7711030A46A` |
| Monthly budget | 2 USD (`DEMO_SCALE=10`) |
| Voting window / notice period | 180 s / 60 s |
| `checkPayee` | true (HSP credits `pay_to` in full: smoke payment) |
| `DolTreasuryFactory` | `0x4ca4e37Bc5E37d802F8672f8AaBD22F1a9798215`, [verified on Etherscan](https://sepolia.etherscan.io/address/0x4ca4e37Bc5E37d802F8672f8AaBD22F1a9798215#code), deployment `0x0da78999478e984a70909cae89387cf294aa8b4bb7950301e284c0bf6eca783a` (3 December 2026) |
| Agent approval (`setup-agent`) | `0xcb3223e2e9e25d4cb70123d8d14208f57918426b470b18001c7b683eeb270112` |
| Server | https://dol-treasury.fly.dev/, `HSP_MODE=live`, Neon branch `treasury-76305e-sepolia` |

Settings checked on-chain with `cast call` after deployment: token, `checkPayee`, `monthlyBudget`, `phase` (0, Funding), founder, agent, voting window, notice period.

## Ethereum Sepolia, v0.3, 3 December 2026

`DolTreasury` v0.3 (delegation, wind-down, returns, milestones) on the same settings as the v0.2 treasury above. The v0.2 treasury stays as the record of the first live payment.

| Item | Value |
| --- | --- |
| `DolTreasury` v0.3 | `0xC7fC113d8959795e2A93609bCdE60AB004199843`, [verified on Etherscan](https://sepolia.etherscan.io/address/0xC7fC113d8959795e2A93609bCdE60AB004199843#code) |
| Deployment transaction | `0x5a3b6c66372f37c34e58efc027ff3c4dfcecf67208bb80e564dd4a6a010470f9` |
| Settings | USDC, budget 2 USD, voting window 180 s, notice 60 s, fee allowance 5%, `checkPayee` true |
| Agent approval (`setup-agent`) | `0x35ce0cb4ef20d96a767e4037b549a1d8cd11e35d0976761160838b4e2b74339a` |
| Server | https://dol-treasury.fly.dev/, `HSP_MODE=live`, Neon branch `treasury-c7fc11-sepolia-v03` |
| Final run | `docs/runs/2026-12-03-v03-final-run.md`: 7 of 7 checks passed |
