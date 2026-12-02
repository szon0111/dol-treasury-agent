import type { Hex } from "viem";
import { Treasury } from "../src/chain/treasury";
import { loadConfig } from "../src/config";
import { openDb } from "../src/db/client";
import { founderRetry } from "../src/payer/payer";

const id = process.argv[2];
if (!id || !/^0x[0-9a-fA-F]{64}$/.test(id)) {
  console.error("usage: bun run retry <invoiceId>");
  process.exit(1);
}
const cfg = loadConfig(process.env);
const db = await openDb(cfg.DATABASE_URL);
const chain = new Treasury({
  rpcUrl: cfg.RPC_URL, chainId: cfg.CHAIN_ID, address: cfg.TREASURY_ADDRESS,
  agentKey: cfg.AGENT_KEY, relayerKey: cfg.RELAYER_KEY,
});
console.log(await founderRetry(db, chain, id.toLowerCase() as Hex));
