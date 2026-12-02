// server/scripts/backer-agent.ts
// Usage (from server/): BASE_URL=https://dol-treasury.fly.dev BACKER=b50 VOTE_DELAY_S=45 bun run backer-agent
// v0.3: the agent votes as the backer's delegate with its own key (agent50 or agent30 in
// server/.rehearsal/keys.json, created if missing). Name it as delegate once first:
//   RPC_URL=… CHAIN_ID=… TREASURY_ADDRESS=… BACKER=b50 bun run scripts/set-delegate.ts
// BACKER_ADDRESS: the backer's address when its key is not in keys.json (a browser wallet).
// VOTE_DELAY_S: wait this long after first seeing a proposal (the 5 USD agent waits, so the 3 USD agent votes first).
// Reads ANTHROPIC_API_KEY from the environment (server/.env.local). Prints no key. Stops with Ctrl-C.
import { getAddress, isAddress, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { voteOnce } from "./backer-agent/agent";
import { claudeDecider } from "./backer-agent/claude";
import { AGENT_KEY_NAMES, loadKeys } from "./backer-agent/keys";
import { MANDATES } from "./backer-agent/mandates";

const who = process.env.BACKER;
if (who !== "b50" && who !== "b30") throw new Error("set BACKER to b50 or b30");
if (!process.env.ANTHROPIC_API_KEY) throw new Error("set ANTHROPIC_API_KEY in server/.env.local");
const baseUrl = (process.env.BASE_URL ?? "https://dol-treasury.fly.dev").replace(/\/$/, "");
const keys = loadKeys();
const key = keys[AGENT_KEY_NAMES[who]]!;
const agent = privateKeyToAccount(key).address;
const backerEnv = process.env.BACKER_ADDRESS;
if (backerEnv && !isAddress(backerEnv)) throw new Error("BACKER_ADDRESS must be a 0x address");
const backer: Address = backerEnv ? getAddress(backerEnv) : keys[who] ? privateKeyToAccount(keys[who]!).address : (() => {
  throw new Error(`no ${who} key in server/.rehearsal/keys.json; set BACKER_ADDRESS`);
})();
const pos = (await (await fetch(`${baseUrl}/backers/${backer}`)).json()) as { delegate: string | null };
if (pos.delegate?.toLowerCase() !== agent.toLowerCase()) {
  throw new Error(`the backer ${backer} has not named this agent (${agent}) as delegate: run BACKER=${who} bun run scripts/set-delegate.ts first`);
}
const mandate = MANDATES[who];
const decide = claudeDecider();
const delayMs = Number(process.env.VOTE_DELAY_S ?? "0") * 1000;
const firstSeen = new Map<string, number>();
console.log(`${mandate.name} (${agent}, delegate of ${backer}) watching ${baseUrl}/proposals. Mandate: ${mandate.text}`);
for (;;) {
  try {
    for (const a of await voteOnce({ baseUrl, key, backer, mandate, decide, delayMs, firstSeen, log: console.log })) {
      if (a.skipped) console.log(`${a.invoiceId} skipped: ${a.skipped}`);
    }
  } catch (e) {
    console.log(`poll failed: ${(e as Error).message}`);
  }
  await Bun.sleep(5_000);
}
