// Plan 4B Task 3: one live HSP payment from the agent wallet, outside the treasury (gap B10).
// Runs on the Fly machine only: HSP allowlists its IPv4 egress.
//   bun run scripts/hsp-smoke.ts <payee address> [amount USD, default 0.10]
//   bun run scripts/hsp-smoke.ts --query <flow_id> <payee address>   (poll only; never pays again)
//   PAYER=<contract> bun run scripts/hsp-smoke.ts <payee> [amount]    (contract as payer: the contract's
//     ERC-1271 isValidSignature accepts the agent's signature; HSP is asked to pull from the contract)
// Reads AGENT_KEY, RPC_URL, CHAIN_ID, MERCHANT_NAME, HSP_URL, HSP_TOKEN_SYMBOL from the environment.
// Prints no keys.
import { createPublicClient, erc20Abi, getAddress, http, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { buildCartMandate } from "../src/hsp/cart";
import { LiveHsp } from "../src/hsp/live";
import type { PaymentQuery } from "../src/hsp/types";
import { newInvoiceId, parseUsd } from "../src/money";
import { orderProblem, typedDataProblem } from "../src/payer/checkTypedData";

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is not set`);
  return v;
};
const queryOnly = process.argv[2] === "--query";
const flowArg = queryOnly ? process.argv[3] : undefined;
const payee = getAddress((queryOnly ? process.argv[4] : process.argv[2]) ?? "");
const amountUsd = queryOnly ? "0" : (process.argv[3] ?? "0.10");
const agent = privateKeyToAccount(env("AGENT_KEY") as `0x${string}`);
// The address that pays: the agent wallet, or a contract whose ERC-1271 check accepts the agent's signature.
const payer = getAddress(process.env.PAYER ?? agent.address);
const chainId = Number(env("CHAIN_ID"));
const merchant = env("MERCHANT_NAME");
const pub = createPublicClient({ transport: http(env("RPC_URL")) });
const hsp = await LiveHsp.http(process.env.HSP_URL ?? "https://mcp-qa.hashkeymerchant.com/", undefined, {
  chainId,
  symbol: process.env.HSP_TOKEN_SYMBOL ?? "USDC",
});
const config = await hsp.getChainConfig();
const bal = (a: Address) => pub.readContract({ address: config.token, abi: erc20Abi, functionName: "balanceOf", args: [a] });
const step = (k: string, v: unknown) => console.log(`SMOKE ${k} ${JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x))}`);
step("start", { at: new Date().toISOString(), chainId, token: config.token, payee, amountUsd, agent: agent.address, payer, queryOnly });

const done = (q: PaymentQuery) => ["payment-safe", "payment-finalized", "payment-failed"].includes(q.status);
async function pollUntilDone(flowId: string): Promise<PaymentQuery> {
  let q = await hsp.queryPayment({ flowId, expectedMerchantName: merchant });
  step("status", q.status);
  for (let i = 0; i < 40 && !done(q); i++) {
    await Bun.sleep(15_000);
    q = await hsp.queryPayment({ flowId, expectedMerchantName: merchant });
    step("status", q.status);
  }
  return q;
}

let flowId: string;
let payeeBefore: bigint | null = null;
let tokenTotalRaw: bigint | null = null;
if (queryOnly) {
  if (!flowArg) throw new Error("--query needs a flow_id");
  flowId = flowArg;
} else {
  const amountRaw = parseUsd(amountUsd, config.decimals);
  const cap = (amountRaw * 105n) / 100n;
  const payerBefore = await bal(payer);
  if (payerBefore < cap) throw new Error(`the payer holds ${payerBefore}, and needs at least ${cap}`);
  payeeBefore = await bal(payee);
  step("payeeBefore", payeeBefore);

  const id = newInvoiceId();
  const order = await hsp.createOrder({
    merchantName: merchant,
    payTo: payee,
    cartMandate: buildCartMandate({ invoiceId: id, amountUsd, payTo: payee, config, now: new Date() }),
  });
  flowId = order.flowId;
  step("order", order);
  const op = orderProblem(await hsp.getOrder(flowId), { payee, config });
  if (op) throw new Error(`refusing to sign: ${op}`);
  const prep = await hsp.preparePayment({ flowId, payer, protocol: config.protocol });
  tokenTotalRaw = prep.tokenTotalRaw;
  step("tokenTotalRaw", prep.tokenTotalRaw);
  step("quoteExpiresAt", prep.quoteExpiresAt.toISOString());
  const tp = typedDataProblem(prep, { agent: payer, payee, config, nowMs: Date.now() });
  if (tp) throw new Error(`refusing to sign: ${tp}`);
  if (prep.tokenTotalRaw > cap) throw new Error(`quote ${prep.tokenTotalRaw} is above the amount plus 5% (${cap})`);
  const signature = await agent.signTypedData(prep.eip712 as never);
  const fin = await hsp.finalizePayment({
    flowId,
    signature,
    cartHash: prep.cartHash,
    paymentPayload: prep.paymentPayload,
    paymentMandateContents: prep.paymentMandateContents,
  });
  step("submitting", { flowId, note: `a rerun after this line must use --query ${flowId}` });
  const sub = await hsp.submitPayment({ paymentMandateJson: fin.paymentMandateJson });
  step("submitStatus", sub.status);
}

const q = await pollUntilDone(flowId);
step("query", q);
const payeeAfter = await bal(payee);
step("payeeAfter", payeeAfter);
if (payeeBefore !== null) {
  const rise = payeeAfter - payeeBefore;
  step("payeeRise", rise);
  step("payeeRiseEqualsTokenTotalRaw", tokenTotalRaw !== null && rise === tokenTotalRaw);
  step("checkPayeeWouldPass", rise >= parseUsd(amountUsd, config.decimals));
}
process.exit(q.status === "payment-safe" || q.status === "payment-finalized" ? 0 : 1);
