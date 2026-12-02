// SPEC.md "End-to-end run" steps 1 to 7 against a running Dol server.
// Plan 4A: HSK testnet with the HSP stand-in. Every hash in the record comes
// from a receipt or from the server; nothing is made up.
import { createPublicClient, createWalletClient, defineChain, erc20Abi, formatUnits, http, type Abi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { runVendor } from "../../../agents/vendor/vendor";
import { treasuryAbi } from "../../src/chain/abi";
import { PHASES, STATES } from "../../src/chain/treasury";

export const MINT_ABI = [
  {
    type: "function",
    name: "mint",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [],
  },
] as const;

export type BackerName = "b50" | "b30" | "b20";
/** Deposits in whole USD before `scale`. */
export const DEPOSITS: Record<BackerName, string> = { b50: "50", b30: "30", b20: "20" };

export interface Actor {
  address: Address;
  /** No key: a person deposits and votes in the browser. */
  key?: Hex;
}

export type PersonTask =
  | { kind: "deposit"; backer: BackerName; address: Address; amount: string; canMint: boolean }
  | { kind: "vote"; backer: BackerName; address: Address; invoiceId: Hex; amount: string; support: boolean };

export interface RehearseOptions {
  baseUrl: string;
  rpcUrl: string;
  chainId: number;
  founderKey: Hex;
  vendorKey: string;
  vendorPayee: Address;
  backers: Record<BackerName, Actor>;
  /** Called once when a person must act (to show the task). rehearse() then polls the chain until `done()`. */
  waitForPerson?: (task: PersonTask, done: () => Promise<boolean>) => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
  log?: (s: string) => void;
  pollMs?: number;
  /** Wei the founder sends a scripted backer whose balance is below half of it. */
  gasTopUp?: bigint;
  /** 10 divides every amount by 10: deposits 5 / 3 / 2, invoices 0.5 / 5 / 3 (gap B12). The treasury's budget must match (20 / scale). */
  scale?: 1 | 10;
  /** Whether the token has an open mint. Default: `canMint` from GET /treasury. Without one, the founder funds the backers. */
  canMint?: boolean;
}

export interface Step {
  step: string;
  tx?: Hex;
  invoiceId?: Hex;
  note?: string;
}

export interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

export interface RunRecord {
  treasury: Address;
  chainId: number;
  startBlock: string;
  steps: Step[];
  checks: Check[];
}

const DEPOSIT_WAIT_MS = 15 * 60_000;

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

export async function rehearse(o: RehearseOptions): Promise<RunRecord> {
  const log = o.log ?? console.log;
  const sleep = o.sleep ?? ((ms: number) => Bun.sleep(ms));
  const chain = defineChain({
    id: o.chainId,
    name: `chain ${o.chainId}`,
    nativeCurrency: { name: "HSK", symbol: "HSK", decimals: 18 },
    rpcUrls: { default: { http: [o.rpcUrl] } },
  });
  const pub = createPublicClient({ chain, transport: http(o.rpcUrl), pollingInterval: 1_000 });
  const t = await getJson<{ treasury: Address; token: Address; decimals: number; noticePeriod: number; canMint: boolean; hspMode: string }>(`${o.baseUrl}/treasury`);
  const unit = 10n ** BigInt(t.decimals);
  const scale = BigInt(o.scale ?? 1);
  const canMint = o.canMint ?? t.canMint;
  /** A whole-USD demo amount after scaling, as raw units and as text ("0.5", "5"). */
  const raw = (usd: number) => (BigInt(usd) * unit) / scale;
  const txt = (usd: number) => formatUnits(raw(usd), t.decimals);
  const deposit: Record<BackerName, bigint> = { b50: raw(50), b30: raw(30), b20: raw(20) };
  const A5 = txt(5), A50 = txt(50), A30 = txt(30);
  const startBlock = await pub.getBlockNumber();
  const record: RunRecord = { treasury: t.treasury, chainId: o.chainId, startBlock: startBlock.toString(), steps: [], checks: [] };

  const read = <T>(functionName: string, args: readonly unknown[] = []) =>
    pub.readContract({ address: t.treasury, abi: treasuryAbi, functionName, args } as never) as Promise<T>;
  const tokenRead = <T>(functionName: string, args: readonly unknown[]) =>
    pub.readContract({ address: t.token, abi: erc20Abi, functionName, args } as never) as Promise<T>;
  const blockTime = async () => (await pub.getBlock()).timestamp;

  const send = async (key: Hex, address: Address, abi: Abi | readonly unknown[], functionName: string, args: readonly unknown[], label: string) => {
    const w = createWalletClient({ account: privateKeyToAccount(key), chain, transport: http(o.rpcUrl) });
    const hash = await w.writeContract({ address, abi, functionName, args } as never);
    const receipt = await pub.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`${label} reverted: ${hash}`);
    record.steps.push({ step: label, tx: hash });
    log(`${label}: ${hash}`);
    return hash;
  };
  const check = (name: string, ok: boolean, detail: string) => {
    record.checks.push({ name, ok, detail });
    log(`${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
  };
  // The chain decides when a person has acted: after the callback returns,
  // keep checking until done() is true or throws (deadline, 15-minute limit).
  const person = async (task: PersonTask, done: () => Promise<boolean>) => {
    if (o.waitForPerson) await o.waitForPerson(task, done);
    else log(`Waiting for you: ${JSON.stringify(task)}`);
    while (!(await done())) await sleep(3_000);
  };

  const gasTopUp = o.gasTopUp ?? 2n * 10n ** 15n; // 0.002 of the gas token (HSK or Sepolia ETH)
  const ensureGas = async (name: BackerName, address: Address) => {
    if ((await pub.getBalance({ address })) >= gasTopUp / 2n) return;
    const w = createWalletClient({ account: privateKeyToAccount(o.founderKey), chain, transport: http(o.rpcUrl) });
    const hash = await w.sendTransaction({ to: address, value: gasTopUp } as never);
    await pub.waitForTransactionReceipt({ hash });
    record.steps.push({ step: `${name} gas`, tx: hash });
    log(`${name} gas: ${hash}`);
  };

  // Review Focus 3: only a fresh treasury (B12: one rehearsal per deployment).
  let phase = PHASES[Number(await read<number>("phase"))]!;
  if (phase === "Operating") throw new Error(`treasury ${t.treasury} is not fresh: it is already Operating. Deploy a new one (gap B12).`);

  // start() cannot be undone, so prove the vendor key works before any transaction.
  // The server checks the key before the body: a known key with an empty body answers 400 and creates nothing.
  const probe = await fetch(`${o.baseUrl}/invoices`, {
    method: "POST",
    headers: { authorization: `Bearer ${o.vendorKey}`, "content-type": "application/json" },
    body: "{}",
  });
  if (probe.status !== 400) throw new Error(`the server did not accept the vendor key (POST /invoices answered ${probe.status}); no transaction was sent`);

  const lastTx = async (eventName: "Deposited" | "Voted", args: Record<string, unknown>) => {
    const logs = (await pub.getContractEvents({ address: t.treasury, abi: treasuryAbi, eventName, args, fromBlock: startBlock } as never)) as { transactionHash: Hex }[];
    return logs.at(-1)?.transactionHash;
  };

  // SPEC step 2: three backers deposit 50, 30 and 20 USD.
  if (phase === "Funding") {
    if (!canMint) {
      // HSP's token has no open mint: the founder funds each backer, and must hold enough before anything is sent.
      const short: { name: BackerName; address: Address; amount: bigint }[] = [];
      for (const name of ["b50", "b30", "b20"] as const) {
        const a = o.backers[name];
        if ((await read<bigint>("weightOf", [a.address])) >= deposit[name]) continue;
        const have = await tokenRead<bigint>("balanceOf", [a.address]);
        if (have < deposit[name]) short.push({ name, address: a.address, amount: deposit[name] - have });
      }
      const need = short.reduce((x, y) => x + y.amount, 0n);
      const founder = privateKeyToAccount(o.founderKey).address;
      const has = await tokenRead<bigint>("balanceOf", [founder]);
      const usd2 = (v: bigint) => `${(Number(v) / Number(unit)).toFixed(2)} USD`;
      if (has < need) throw new Error(`the founder holds ${usd2(has)}; the rehearsal needs ${usd2(need)}. No transaction was sent.`);
      for (const x of short) await send(o.founderKey, t.token, erc20Abi, "transfer", [x.address, x.amount], `${x.name} funded by founder`);
    }
    for (const name of ["b50", "b30", "b20"] as const) {
      const a = o.backers[name];
      const amount = deposit[name];
      const deposited = async () => (await read<bigint>("weightOf", [a.address])) >= amount;
      if (await deposited()) {
        record.steps.push({ step: `${name} deposit`, note: "already deposited" });
        continue;
      }
      if (!a.key) {
        const until = Date.now() + DEPOSIT_WAIT_MS;
        await person({ kind: "deposit", backer: name, address: a.address, amount: formatUnits(amount, t.decimals), canMint }, async () => {
          if (await deposited()) return true;
          if (Date.now() > until) throw new Error(`no ${formatUnits(amount, t.decimals)} USD deposit from ${a.address} after 15 minutes`);
          return false;
        });
        record.steps.push({ step: `${name} deposit`, tx: await lastTx("Deposited", { backer: a.address }), note: "done in the browser" });
        continue;
      }
      await ensureGas(name, a.address);
      if ((await tokenRead<bigint>("balanceOf", [a.address])) < amount) {
        if (!canMint) throw new Error(`${name} (${a.address}) holds less than its deposit, and the token cannot be minted`);
        await send(a.key, t.token, MINT_ABI, "mint", [a.address, amount], `${name} mint`);
      }
      if ((await tokenRead<bigint>("allowance", [a.address, t.treasury])) < amount) await send(a.key, t.token, erc20Abi, "approve", [t.treasury, amount], `${name} approve`);
      await send(a.key, t.treasury, treasuryAbi, "deposit", [amount], `${name} deposit`);
    }
    // closeFunding cannot be undone: the weights must be exactly 50, 30 and 20 USD of 100 USD.
    const usdOf = (v: bigint) => `${Number(v) / Number(unit)} USD`;
    for (const name of ["b50", "b30", "b20"] as const) {
      const w = await read<bigint>("weightOf", [o.backers[name].address]);
      if (w !== deposit[name])
        throw new Error(`${name} (${o.backers[name].address}) has deposited ${usdOf(w)}, not ${usdOf(deposit[name])}. Funding is still open: withdraw on the treasury page and deposit again.`);
    }
    const total = await read<bigint>("totalContributed");
    if (total !== raw(100)) throw new Error(`total deposits are ${usdOf(total)}, not ${usdOf(raw(100))}: another wallet deposited. Funding is still open; that wallet must withdraw, or deploy a new treasury (gap B12).`);
    await send(o.founderKey, t.treasury, treasuryAbi, "closeFunding", [], "closeFunding");
    phase = "Closing";
  }
  if (phase === "Closing") {
    const startable = (await read<bigint>("closedAt")) + BigInt(t.noticePeriod);
    while ((await blockTime()) <= startable) await sleep(5_000);
    await send(o.founderKey, t.treasury, treasuryAbi, "start", [], "start");
  }

  // SPEC steps 3 to 6: the vendor agent sends 5, 50 and 30 USD; backers vote.
  const vote = async (name: BackerName, id: Hex, amount: string, support: boolean) => {
    const a = o.backers[name];
    const label = `${name} ${support ? "approve" : "reject"} ${amount} USD`;
    if (!a.key) {
      await person({ kind: "vote", backer: name, address: a.address, invoiceId: id, amount, support }, async () => {
        if (await read<boolean>("hasVoted", [id, a.address])) return true;
        const p = await read<{ deadline: bigint }>("getPayment", [id]);
        if ((await blockTime()) > p.deadline) throw new Error(`the vote window closed before ${a.address} voted on the ${amount} USD invoice`);
        return false;
      });
      record.steps.push({ step: label, invoiceId: id, tx: await lastTx("Voted", { invoiceId: id, backer: a.address }), note: "done in the browser" });
      return;
    }
    const proposals = await getJson<{ invoiceId: Hex; typedData: { domain: never; types: never; message: { invoiceId: Hex; payee: Address; amount: string; purposeHash: Hex } } }[]>(`${o.baseUrl}/proposals`);
    const p = proposals.find((x) => x.invoiceId === id);
    if (!p) throw new Error(`the ${amount} USD invoice ${id} is not open for a vote`);
    const m = p.typedData.message;
    const signature = await privateKeyToAccount(a.key).signTypedData({
      domain: p.typedData.domain,
      types: p.typedData.types,
      primaryType: "Vote",
      message: { invoiceId: m.invoiceId, payee: m.payee, amount: BigInt(m.amount), purposeHash: m.purposeHash, support },
    } as never);
    const res = await fetch(`${o.baseUrl}/proposals/${id}/vote`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ support, signature }),
    });
    const body = (await res.json()) as { txHash?: Hex; error?: string };
    if (!res.ok || !body.txHash) throw new Error(`${label} refused: ${res.status} ${body.error ?? ""}`);
    record.steps.push({ step: label, invoiceId: id, tx: body.txHash });
    log(`${label}: ${body.txHash}`);
  };

  const vendorBefore = await tokenRead<bigint>("balanceOf", [o.vendorPayee]);
  let budgetAfter5: bigint | null = null;
  let stateAfter50Alone: string | null = null;
  const results = await runVendor({
    baseUrl: o.baseUrl,
    key: o.vendorKey,
    payee: o.vendorPayee,
    amounts: [A5, A50, A30],
    pollMs: o.pollMs ?? 3_000,
    timeoutMs: 15 * 60_000,
    log,
    onStatus: async (id, status, amount) => {
      if (amount === A5 && status === "paid") budgetAfter5 = await read<bigint>("budgetLeft");
      if (status !== "voting") return;
      if (amount === A50) {
        await vote("b50", id as Hex, amount, true);
        stateAfter50Alone = STATES[Number((await read<{ state: number }>("getPayment", [id])).state)]!;
        await vote("b20", id as Hex, amount, true);
      }
      if (amount === A30) {
        await vote("b30", id as Hex, amount, false);
        await vote("b20", id as Hex, amount, false);
      }
    },
  });

  // The on-chain record of each invoice, from events and from the server.
  const payments: Record<string, { releasedAmount: bigint; state: number }> = {};
  for (const r of results) {
    const id = r.invoiceId as Hex;
    for (const eventName of ["Requested", "Released", "Paid"] as const) {
      const logs = await pub.getContractEvents({ address: t.treasury, abi: treasuryAbi, eventName, args: { invoiceId: id }, fromBlock: startBlock } as never);
      for (const l of logs as { transactionHash: Hex }[]) record.steps.push({ step: `${r.amount} USD ${eventName.toLowerCase()}`, invoiceId: id, tx: l.transactionHash });
    }
    const row = await getJson<{ paymentTxHash: Hex | null }>(`${o.baseUrl}/invoices/${id}`);
    const via = t.hspMode === "live" ? "HSP" : "HSP stand-in";
    if (row.paymentTxHash) record.steps.push({ step: `${r.amount} USD payment (${via})`, invoiceId: id, tx: row.paymentTxHash });
    payments[r.amount] = await read<{ releasedAmount: bigint; state: number }>("getPayment", [id]);
  }

  // SPEC steps 3 to 7.
  const byAmount = Object.fromEntries(results.map((r) => [r.amount, r.status]));
  const released = payments[A5]!.releasedAmount + payments[A50]!.releasedAmount;
  const treasuryBalance = await tokenRead<bigint>("balanceOf", [t.treasury]);
  const vendorDelta = (await tokenRead<bigint>("balanceOf", [o.vendorPayee])) - vendorBefore;
  const usd = (v: bigint | null) => (v === null ? "not read" : `${Number(v) / Number(unit)} USD`);
  check(`the ${A5} USD invoice is paid with no vote`, byAmount[A5] === "paid", `status ${byAmount[A5]}`);
  check(`budget left is ${txt(15)} USD after the ${A5} USD payment`, budgetAfter5 === raw(15), usd(budgetAfter5));
  check(`the ${txt(50)} USD backer alone does not pass the ${A50} USD invoice`, stateAfter50Alone === "Voting", `state after one vote: ${stateAfter50Alone}`);
  check(`the ${A50} USD invoice is paid after the ${txt(50)} and ${txt(20)} USD backers approve`, byAmount[A50] === "paid", `status ${byAmount[A50]}`);
  check(
    `the ${A30} USD invoice is rejected and nothing is released`,
    byAmount[A30] === "rejected" && payments[A30]!.releasedAmount === 0n && STATES[payments[A30]!.state] === "Rejected",
    `status ${byAmount[A30]}, released ${usd(payments[A30]!.releasedAmount)}`,
  );
  check(`the treasury holds ${txt(100)} USD less what was released`, treasuryBalance === raw(100) - released, `${usd(treasuryBalance)}, released ${usd(released)}`);
  check("the vendor received what was released", vendorDelta === released, `vendor received ${usd(vendorDelta)}`);
  return record;
}

export function toMarkdown(r: RunRecord): string {
  const lines = [
    `Treasury \`${r.treasury}\` on chain ${r.chainId}, from block ${r.startBlock}.`,
    "",
    "| Step | Transaction | Note |",
    "| --- | --- | --- |",
    ...r.steps.map((s) => `| ${s.step} | ${s.tx ? `\`${s.tx}\`` : "–"} | ${s.note ?? (s.invoiceId ? `invoice \`${s.invoiceId}\`` : "")} |`),
    "",
    "| Check | Result | Detail |",
    "| --- | --- | --- |",
    ...r.checks.map((c) => `| ${c.name} | ${c.ok ? "PASS" : "FAIL"} | ${c.detail} |`),
  ];
  return lines.join("\n");
}
