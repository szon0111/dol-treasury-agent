# Contract as payer: probe, 3 December 2026

Question: can HSP pull a payment straight from a contract (the treasury) instead of from the agent wallet?

## Step 1: the token accepts a contract signature (passed)

- Sepolia USDC `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`, implementation `0xda317c1d3e835dd5f1be459006471acaa1289068`, has `transferWithAuthorization(..., bytes signature)` (selector `0xcf092995`, Circle FiatToken v2.2).
- Probe contract `0x896737333e0F4649cE21865BaF68BEe46d05107b` (ERC-1271: `isValidSignature` accepts a 65-byte ECDSA signature by the agent key) held 0.10 USDC.
- An EIP-3009 authorization with `from` = the probe, signed by the agent, moved 0.01 USDC to the test vendor: transaction `0xbb0262b0181ad17e8a42047d62443f50368654b1c9cbf9afbde69481ca4e26bd` (status success).

## Step 2: HSP with the contract as payer (refused)

`scripts/hsp-smoke.ts` with `PAYER=0x896737333e0F4649cE21865BaF68BEe46d05107b`, 0.05 USD to the test vendor, run from the allowlisted Fly machine:

| Call | Result |
| --- | --- |
| `create_order`, `get_order` | accepted (`flow_id` `d4494db0-7201-4c8d-ba97-7aca955817ae`) |
| `prepare_payment` with `payer` = the contract | accepted: EIP-712 `from` = the contract, `token_total_raw` 50016 |
| `finalize_payment` with the agent's signature | accepted |
| `submit_payment` | **refused: gateway status 400, code 30009, "payment mandate signature or content is invalid"** |

Nothing moved; the probe still holds 0.09 USDC.

## Conclusion

The token side works. HSP's gateway checks the payer's signature off-chain as an EOA signature (the signer must be the `from` address), so it refuses a contract payer. Dol therefore keeps the agent wallet as the payer, with one release at a time. The ask to HSP: validate EIP-3009 signatures with ERC-1271 (as FiatToken v2.2 does on-chain), so a treasury contract can pay directly.
