import { keccak256, stringToBytes } from "viem";
import type { Proposal } from "./api";

export interface VoterState {
  connected: boolean;
  rightChain: boolean;
  chainId: number;
  /** null while the deposit is unknown (loading or failed). */
  contribution: bigint | null;
  depositError?: boolean;
  nowMs: number;
}

/** v0.3: the purposeHash of every wind-down record. Its shown text does not hash to it. */
export const WIND_DOWN_HASH = keccak256(stringToBytes("WIND_DOWN"));

/** A governance record (milestone, wind-down) must sign a zero payee; a wind-down also a zero amount. */
function governanceTermsOk(p: Proposal): boolean {
  const m = p.typedData?.message;
  // A payment never signs a zero payee: a zero payee is a governance record wearing a payment label.
  if (p.kind !== "milestone" && p.kind !== "windDown") return !/^0x0{40}$/i.test(m?.payee ?? "");
  if (!/^0x0{40}$/i.test(m?.payee ?? "")) return false;
  return p.kind !== "windDown" || m!.amount === "0";
}

/** The amount and payee on the card must be the ones the vote signs. */
function shownTermsOk(p: Proposal): boolean {
  const m = p.typedData?.message;
  if (!m || m.amount === undefined || !m.payee || !p.amount || !p.payee) return false;
  try {
    return BigInt(p.amount.raw) === BigInt(m.amount) && p.payee.toLowerCase() === m.payee.toLowerCase();
  } catch {
    return false;
  }
}

/** Why this wallet cannot vote on p now, or null when it can. */
export function voteBlocker(p: Proposal, v: VoterState): string | null {
  // The page shows the server's copy of the purpose; the vote signs typedData.message.purposeHash.
  // The text must hash to the signed value, and both hashes must agree. A missing hash blocks the vote.
  // A wind-down (API v0.3) compares the hash with keccak256("WIND_DOWN") instead of hashing the text.
  const signed = p.typedData?.message?.purposeHash;
  const expected = (p.kind === "windDown" ? WIND_DOWN_HASH : keccak256(stringToBytes(p.purpose ?? ""))).toLowerCase();
  if (!signed || !p.purposeHash || expected !== signed.toLowerCase() || p.purposeHash.toLowerCase() !== signed.toLowerCase() || !governanceTermsOk(p) || !shownTermsOk(p))
    return "The purpose text does not match the on-chain record. Do not vote; report it.";
  if (!v.connected) return "Connect a wallet to vote.";
  if (!v.rightChain) return `Switch your wallet to chain ${v.chainId} to vote.`;
  if (v.nowMs > Date.parse(p.deadline)) return "Voting is closed.";
  if (p.voted) return "You voted on this payment.";
  if (v.contribution === null) return v.depositError ? "Could not read your deposit. Retrying…" : "Checking your deposit…";
  if (v.contribution === 0n) return "Only backers can vote.";
  return null;
}
