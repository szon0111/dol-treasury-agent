import { useState } from "react";
import type { Phase } from "../components/PhaseLabel";
import type { Abi, Address } from "viem";
import { useWriteContract } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import { wagmiConfig } from "../wagmi";
import { shortError } from "../lib/errors";

export { shortError };

export interface Call {
  address: Address;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
}


/** Sends calls one after another from the connected wallet and waits for each receipt. */
export function useSendTx() {
  const { mutateAsync } = useWriteContract();
  const [busy, setBusy] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(label: string, calls: Call[]): Promise<boolean> {
    setBusy(label);
    setError(null);
    try {
      for (const call of calls) {
        setPhase("wallet");
        const hash = await mutateAsync(call as never);
        setPhase("chain");
        const receipt = await waitForTransactionReceipt(wagmiConfig, { hash });
        if (receipt.status !== "success") throw new Error(`${call.functionName} reverted`);
      }
      return true;
    } catch (e) {
      setError(shortError(e));
      return false;
    } finally {
      setBusy(null);
      setPhase(null);
    }
  }

  return { run, busy, phase, error };
}
