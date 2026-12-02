import { Spinner } from "@/components/portal";

/** What an on-chain action waits for: the wallet's signature, then the transaction (or the server's relay). */
export type Phase = "wallet" | "chain" | null;

const PHASE_TEXT: Record<Exclude<Phase, null>, string> = {
  wallet: "Confirm in your wallet…",
  chain: "Waiting for the chain…",
};

/** A button's label: a spinner and what it waits for while busy, else the idle label. */
export function PhaseLabel({ phase, idle }: { phase: Phase; idle: React.ReactNode }) {
  if (!phase) return <>{idle}</>;
  return (
    <span className="inline-flex items-center gap-2" aria-live="polite">
      <Spinner />
      {PHASE_TEXT[phase]}
    </span>
  );
}
