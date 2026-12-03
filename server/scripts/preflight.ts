// Read-only pre-flight check for the demo. It sends nothing, signs nothing and reads no secret.
// Usage (from server/): bun run scripts/preflight.ts            (defaults to the production app)
//   BASE_URL=… RPC_URL=… bun run scripts/preflight.ts
// Prints one line per check: ok / warn / FAIL. Exits 1 if any required check fails.
import { createPublicClient, erc20Abi, formatEther, formatUnits, http, parseAbi, type Address, type Hex } from "viem";

const BASE = (process.env.BASE_URL ?? "https://dol-treasury.fly.dev").replace(/\/$/, "");
const RPC = process.env.RPC_URL ?? "https://ethereum-sepolia-rpc.publicnode.com";

// Public facts (README, docs/deployments.md). No key material.
const ALLOWLISTED_IP = "209.71.120.227"; // HSP allowlists the server's dedicated IPv4 egress.
const TREASURY: Address = "0xC7fC113d8959795e2A93609bCdE60AB004199843";
const FACTORY: Address = "0x4ca4e37Bc5E37d802F8672f8AaBD22F1a9798215";
const USDC: Address = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";
const AGENT: Address = "0x04B2c5B7182d2875417F7be243e72c6B3B32b796";
const RELAYER: Address = "0xff104563ae106D6180e99aBbc456d7711030A46A";
const FOUNDER: Address = "0x04483A4B9144c17985c52a27091ec3e07172c33c";
const BACKERS: { name: string; backer: Address; delegate: Address }[] = [
  { name: "5 USD backer", backer: "0xF5d6729a745c3ddc9fc7aDCf0063A83072fe21c2", delegate: "0x2eA1a7F830a7e00882283dCDF93a1AF5c1C02082" },
  { name: "3 USD backer", backer: "0xB9531858c538A7706FfB38CD2a5Bd10aFE32556F", delegate: "0x5046D50393fb456A3d2ecf12AAd6224489C5eD2d" },
];
// The paid invoice in the README's track table, and its four transactions.
const README_INVOICE = "0x44bb2a5ea567b265254ceb1f7e1fd630402b96a1a9bccf9403f637ffc040d2a0";
const README_TXS: Hex[] = [
  "0x254c903ba16f580c3d4959b765262d9288d874dc42e990343f2b9b8864ff363d",
  "0x886faf4c45eccf4241c9b9062923297bfa644278fbb1f8d095e52ea593b60245",
  "0x73d4dc8400f346db3169137fd1bd8c6a08d40f64200b78571f674f935e8386d3",
  "0xf3a61bbd52493257da2a8d9730a6d0b7172126de741f16b72d0e0aab27e82118",
  "0xa61208d511a5d9f81a87df9b0935ad5a473da19ef3c64a4b0467e13451804e03",
  "0xd183d2c4c3f6df7ea2d26fa4885395bef911a193c5f3200c595e380401360581",
  "0xcb8cc85c1666ff7e7803be2dafed76523aa20a1fe8fbc79aa53d7f89f9491b88",
  "0x2f78de3715dc64edeff8bdab52d4dac0fd5c1174918f7678d6868a4367768ae6",
];

const pub = createPublicClient({ transport: http(RPC) });
let failed = 0;
const line = (level: "ok" | "warn" | "FAIL", name: string, detail: string) => {
  if (level === "FAIL") failed++;
  console.log(`${level.padEnd(4)}  ${name}: ${detail}`);
};
async function check(name: string, required: boolean, fn: () => Promise<[boolean, string]>) {
  try {
    const [ok, detail] = await fn();
    line(ok ? "ok" : required ? "FAIL" : "warn", name, detail);
  } catch (e) {
    line(required ? "FAIL" : "warn", name, (e as Error).message.split("\n")[0]!.slice(0, 160));
  }
}
const json = async (path: string) => {
  const r = await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`${path} answered ${r.status}`);
  return r.json() as Promise<any>;
};
const usdc = (a: Address) => pub.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [a] });
const eth = (a: Address) => pub.getBalance({ address: a });

console.log(`Dol pre-flight, ${new Date().toISOString()}, server ${BASE}, RPC ${RPC}\n`);

await check("server egress IP is the HSP-allowlisted address", true, async () => {
  const { ip } = await json("/api/ip");
  return [ip === ALLOWLISTED_IP, `${ip} (expected ${ALLOWLISTED_IP})`];
});
await check("health endpoint", true, async () => {
  const h = await json("/healthz");
  return [h.ok === true, JSON.stringify(h)];
});
await check("server runs live HSP on the v0.3 treasury", true, async () => {
  const t = await json("/treasury");
  const ok = t.hspMode === "live" && t.treasury?.toLowerCase() === TREASURY.toLowerCase() && t.chainId === 11155111 && t.phase === "Operating";
  return [ok, `hspMode ${t.hspMode}, chain ${t.chainId}, treasury ${t.treasury}, phase ${t.phase}`];
});
await check("background jobs and chain head", true, async () => {
  const s = await json("/status");
  const ok = s.loop.failing.length === 0 && s.chainHead.ageSeconds < 180 && s.invoices.stuck === 0;
  return [ok, `v${s.version}, head age ${s.chainHead.ageSeconds} s, failing [${s.loop.failing.join(", ")}], ${s.invoices.open} open, ${s.invoices.stuck} stuck`];
});
// Scene 4 of docs/demo/morning.md sends a 3.5 USD hostile invoice. It must go to a vote: an amount inside the
// budget left or the milestone budget is approved with no vote, and the payer job would then pay it.
const SCENE4_USD = 3.5;
await check(`scene 4 invoice (${SCENE4_USD} USD) goes to a vote, not straight to approval`, true, async () => {
  const t = await json("/treasury");
  const ok = SCENE4_USD > Number(t.budgetLeft.usd) && SCENE4_USD > Number(t.milestoneBudget.usd);
  return [ok, `budget left ${t.budgetLeft.usd} USD, milestone budget ${t.milestoneBudget.usd} USD, spendable ${t.spendable.usd} USD`];
});
await check("agent wallet holds no USDC outside a release", true, async () => {
  const b = await usdc(AGENT);
  return [b === 0n, `${formatUnits(b, 6)} USDC`];
});
await check("agent wallet has gas (release and settlement)", true, async () => {
  const b = await eth(AGENT);
  return [b >= 5n * 10n ** 15n, `${formatEther(b)} ETH (needs 0.005)`];
});
await check("relayer has gas (votes)", true, async () => {
  const b = await eth(RELAYER);
  return [b >= 5n * 10n ** 15n, `${formatEther(b)} ETH (needs 0.005)`];
});
await check("founder has gas and test USDC", false, async () => {
  const [e, u] = await Promise.all([eth(FOUNDER), usdc(FOUNDER)]);
  return [e >= 10n ** 16n && u >= 2_000_000n, `${formatEther(e)} ETH, ${formatUnits(u, 6)} USDC`];
});
for (const b of BACKERS) {
  await check(`${b.name} delegates to its agent`, true, async () => {
    const d = (await pub.readContract({ address: TREASURY, abi: parseAbi(["function delegateOf(address) view returns (address)"]), functionName: "delegateOf", args: [b.backer] })) as Address;
    return [d.toLowerCase() === b.delegate.toLowerCase(), `delegate ${d}`];
  });
}
await check("factory is deployed", false, async () => {
  const code = await pub.getCode({ address: FACTORY });
  return [!!code && code.length > 2, `${((code?.length ?? 2) - 2) / 2} bytes of code`];
});
await check("README payment record loads", true, async () => {
  const r = await json(`/invoices/${README_INVOICE}`);
  return [r.status === "paid" && r.record.attributionVerified === true, `status ${r.status}, attribution ${r.record.attributionVerified}`];
});
await check("README transactions succeeded on Sepolia", true, async () => {
  const receipts = await Promise.all(README_TXS.map((hash) => pub.getTransactionReceipt({ hash })));
  const good = receipts.filter((r) => r.status === "success").length;
  return [good === README_TXS.length, `${good} of ${README_TXS.length} succeeded`];
});
for (const page of ["/", "/about", "/vote", `/payments/${README_INVOICE}`]) {
  await check(`page ${page}`, true, async () => {
    const r = await fetch(`${BASE}${page}`, { signal: AbortSignal.timeout(15_000) });
    const html = await r.text();
    return [r.ok && html.includes('<div id="root">'), `${r.status}`];
  });
}
await check("Claude key file present for the backer agents (value not printed)", false, async () => {
  const f = Bun.file(`${import.meta.dir}/../.env.local`);
  const has = (await f.exists()) && /^ANTHROPIC_API_KEY=.+$/m.test(await f.text());
  return [has, has ? "server/.env.local has ANTHROPIC_API_KEY" : "missing: the backer agents cannot vote"];
});

console.log(`\n${failed === 0 ? "All required checks passed." : `${failed} required check(s) failed.`}`);
process.exit(failed === 0 ? 0 : 1);
