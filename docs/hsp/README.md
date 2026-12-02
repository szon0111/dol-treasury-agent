# HSP records

- `smoke-20261202.md`: the first live HSP payment from Dol (Ethereum Sepolia, 0.50 USD).
- `contract-payer-probe-20261203.md`: the contract-as-payer probe (USDC accepts ERC-1271; HSP refuses with code 30009).

The HSP tool schemas that the client follows were read live from HSP's MCP endpoint (`tools/list`, `get_chain_config`) on 1 December 2026. They are HashKey's material and are not published here; HSP provides them to allowlisted teams. The server test that compares the client with that snapshot is skipped when the file is absent.
