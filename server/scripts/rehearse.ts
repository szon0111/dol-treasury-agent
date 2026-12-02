// Usage (from server/): see Plan 4A Task 3. Keys are read from the environment
// and from server/.rehearsal/keys.json (git-ignored, mode 0600). No key is printed.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync, writeSync } from "node:fs";
import type { Address, Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { rehearse, toMarkdown, type Actor, type PersonTask } from "./rehearse/run";

const DIR = `${import.meta.dir}/../.rehearsal`;
const KEYS = `${DIR}/keys.json`;

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`set ${name}`);
  return v;
}

mkdirSync(DIR, { recursive: true });
if (!existsSync(KEYS)) {
  writeFileSync(KEYS, JSON.stringify({ b50: generatePrivateKey(), b30: generatePrivateKey(), b20: generatePrivateKey(), vendor: generatePrivateKey() }));
  chmodSync(KEYS, 0o600);
}
const keys = JSON.parse(readFileSync(KEYS, "utf8")) as Record<"b50" | "b30" | "b20" | "vendor", Hex>;
const actor = (k: Hex): Actor => ({ address: privateKeyToAccount(k).address, key: k });
const b20Wallet = process.env.B20_WALLET as Address | undefined;

const baseUrl = need("BASE_URL").replace(/\/$/, "");
const scaleText = process.env.DEMO_SCALE ?? "1";
if (scaleText !== "1" && scaleText !== "10") throw new Error("DEMO_SCALE must be 1 or 10");
const scale = Number(scaleText) as 1 | 10;
const say = (task: PersonTask) =>
  task.kind === "deposit"
    ? `ACTION: in the wallet ${task.address}, open ${baseUrl}/ , ${task.canMint ? 'click "Get 100 test USD", then ' : ""}deposit ${task.amount} USD.`
    : `ACTION: in the wallet ${task.address}, open ${baseUrl}/vote and click "${task.support ? "Approve" : "Reject"}" on the ${task.amount} USD payment. The vote closes about 3 minutes after the invoice.`;

const record = await rehearse({
  baseUrl,
  rpcUrl: need("RPC_URL"),
  chainId: Number(need("CHAIN_ID")),
  founderKey: need("FOUNDER_KEY") as Hex,
  vendorKey: need("VENDOR_KEY"),
  scale,
  vendorPayee: privateKeyToAccount(keys.vendor).address,
  backers: { b50: actor(keys.b50), b30: actor(keys.b30), b20: b20Wallet ? { address: b20Wallet } : actor(keys.b20) },
  // writeSync: an ACTION line must reach a redirected log at once, not when the buffer fills.
  waitForPerson: async (task) => void writeSync(1, `${say(task)}\n`),
});
const file = `${DIR}/run-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
writeFileSync(file, JSON.stringify(record, null, 2));
console.log(`\nRun record: ${file}\n`);
console.log(toMarkdown(record));
process.exit(record.checks.every((c) => c.ok) ? 0 : 1);
