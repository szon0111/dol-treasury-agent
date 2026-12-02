// server/scripts/set-delegate.ts
// Usage (from server/): RPC_URL=… CHAIN_ID=… TREASURY_ADDRESS=… BACKER=b50 bun run scripts/set-delegate.ts
// Sends setDelegate(agent) from the backer key (b50 or b30 in server/.rehearsal/keys.json), naming
// that backer's agent key (agent50 or agent30, created if missing) as its delegate. This is the only
// transaction the backer key sends for its agent. REVOKE=1 sends setDelegate(0x0) instead.
// The backer key pays the gas. Prints no key.
import { getAddress, isAddress, zeroAddress, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { setDelegate } from "./backer-agent/delegate";
import { AGENT_KEY_NAMES, loadKeys } from "./backer-agent/keys";

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`set ${name}`);
  return v;
}

const who = process.env.BACKER;
if (who !== "b50" && who !== "b30") throw new Error("set BACKER to b50 or b30");
const treasury = need("TREASURY_ADDRESS");
if (!isAddress(treasury)) throw new Error("TREASURY_ADDRESS must be a 0x address");
const keys = loadKeys();
const backerKey = keys[who];
if (!backerKey) throw new Error(`no ${who} key in server/.rehearsal/keys.json`);
const agent = privateKeyToAccount(keys[AGENT_KEY_NAMES[who]]!).address;
const delegate: Address = process.env.REVOKE === "1" ? zeroAddress : agent;
const hash = await setDelegate({ rpcUrl: need("RPC_URL"), chainId: Number(need("CHAIN_ID")), treasury: getAddress(treasury), backerKey, delegate });
console.log(`backer ${privateKeyToAccount(backerKey).address} set delegate ${delegate} on treasury ${treasury}: ${hash}`);
