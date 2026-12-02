import { type Address, type Hex, toHex, zeroAddress } from "viem";
import type { Call } from "../hooks/useSendTx";
import { tokenAbi, treasuryAbi } from "./abi";

/** A fresh random bytes32 for a milestone ID (the contract rejects zero and any used ID). */
export function randomId(): Hex {
  for (;;) {
    const id = toHex(crypto.getRandomValues(new Uint8Array(32)));
    if (BigInt(id) !== 0n) return id;
  }
}

/** The v0.3 wallet transactions from "Your position", as calls for useSendTx. */
export function positionCalls(t: { treasury: Address; token: Address }) {
  const treasury = (functionName: string, args?: readonly unknown[]): Call => ({ address: t.treasury, abi: treasuryAbi, functionName, ...(args ? { args } : {}) });
  return {
    setDelegate: (delegate: Address) => [treasury("setDelegate", [delegate])],
    revokeDelegate: () => [treasury("setDelegate", [zeroAddress])],
    claimReturns: () => [treasury("claimReturns")],
    proposeWindDown: () => [treasury("proposeWindDown")],
    exit: () => [treasury("exit")],
    /** Anyone may pay returns. The treasury pulls the amount, so approve it first when the allowance is short. */
    payReturns: (raw: bigint, allowance: bigint): Call[] => [
      ...(allowance < raw ? [{ address: t.token, abi: tokenAbi, functionName: "approve", args: [t.treasury, raw] }] : []),
      treasury("payReturns", [raw]),
    ],
    proposeMilestone: (id: Hex, raw: bigint, text: string) => [treasury("proposeMilestone", [id, raw, text])],
  };
}
