import type { Address } from "viem";
import type { ChainConfig, Prepared } from "../hsp/types";

// Live HSP sets validBefore to prepare_payment time + 3600 s (seen on Sepolia, 2 Dec 2026).
// The payer never signs a second authorization before the first one's validBefore (signatureExpired).
const MAX_WINDOW_MS = 61 * 60_000;
const same = (a: unknown, b: string) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();

/**
 * The agent signs only an EIP-3009 transfer of exactly token_total_raw of the HSP
 * token, from itself to the on-chain payee, on the payment chain, valid for at most
 * 61 minutes. Returns the problem, or null. Permit2 is refused: its signed data does
 * not name the recipient, so the agent could not check where the money goes.
 */
export function typedDataProblem(prep: Prepared, o: { agent: Address; payee: Address; config: ChainConfig; nowMs: number }): string | null {
  const { domain, message, primaryType } = prep.eip712;
  if (Number(domain.chainId) !== o.config.chainId) return `domain chainId ${String(domain.chainId)} is not ${o.config.chainId}`;
  if (o.config.protocol !== "eip3009") return "only eip3009 is accepted in live mode: a Permit2 signature does not name the recipient";
  if (!same(prep.payTo, o.payee)) return "HSP pay_to is not the payee";
  if (!["TransferWithAuthorization", "ReceiveWithAuthorization"].includes(primaryType)) return `primaryType ${primaryType} is not an EIP-3009 transfer`;
  if (!same(domain.verifyingContract, o.config.token)) return `domain verifyingContract is not the token ${o.config.token}`;
  if (!same(message.from, o.agent)) return "message.from is not the agent wallet";
  if (!same(message.to, o.payee)) return "message.to is not the payee";
  try {
    if (BigInt(message.value as string) !== prep.tokenTotalRaw) return `signed amount ${String(message.value)} is not token_total_raw ${prep.tokenTotalRaw}`;
  } catch {
    return "signed amount is not a number";
  }
  let d: bigint;
  try {
    d = BigInt(message.validBefore as string);
  } catch {
    return "signature deadline is not a number";
  }
  if (d * 1000n > BigInt(o.nowMs + MAX_WINDOW_MS)) return "signature deadline is more than 61 minutes away";
  return null;
}

/** The live create_order description: call get_order before signing and check what HSP stored. */
export function orderProblem(order: unknown, o: { payee: Address; config: ChainConfig }): string | null {
  const md = (order as { method_data?: unknown } | null)?.method_data;
  if (!Array.isArray(md) || md.length === 0) return "order has no method_data";
  for (const m of md as Record<string, unknown>[]) {
    const d = (m.data && typeof m.data === "object" ? m.data : m) as Record<string, unknown>;
    if (!same(d.pay_to, o.payee)) return "order pay_to is not the payee";
    if (Number(d.chain_id) !== o.config.chainId) return `order chain_id is not ${o.config.chainId}`;
    if (!same(d.contract_address, o.config.token)) return `order token is not ${o.config.token}`;
  }
  return null;
}
