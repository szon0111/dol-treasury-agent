import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Hex } from "viem";
import { useConnection, useSignTypedData } from "wagmi";
import { CHAIN_ID, POLL_MS } from "../config";
import { useNow } from "../hooks/useNow";
import { shortError } from "../hooks/useSendTx";
import { getBacker, getProposals, getTreasury, postVote, type Proposal } from "../lib/api";
import { voteTypedData } from "../lib/typedData";
import { voteBlocker } from "../lib/vote";
import { Vote } from "lucide-react";
import { EmptyState, LoadingState, Notice, PageHeader, Panel } from "@/components/portal";
import { type Phase } from "../components/PhaseLabel";
import { ProposalCard } from "./ProposalCard";
import { RecentlyDecided } from "./VoteNotes";

export function VotePage() {
  const c = useConnection();
  const nowMs = useNow();
  const sign = useSignTypedData();
  const [state, setState] = useState<{ id: Hex; busy: boolean; message: string | null; phase?: Phase; support?: boolean } | null>(null);
  const proposals = useQuery({ queryKey: ["proposals", c.address], queryFn: () => getProposals(c.address), refetchInterval: POLL_MS });
  const treasury = useQuery({ queryKey: ["treasury"], queryFn: getTreasury, refetchInterval: POLL_MS });
  const me = useQuery({ queryKey: ["backer", c.address], queryFn: () => getBacker(c.address!), enabled: !!c.address, refetchInterval: POLL_MS });

  async function vote(p: Proposal, support: boolean) {
    setState({ id: p.invoiceId, busy: true, message: null, phase: "wallet", support });
    try {
      const signature = await sign.mutateAsync(voteTypedData(p, support) as never);
      // The server relays the vote and waits for the transaction.
      setState({ id: p.invoiceId, busy: true, message: null, phase: "chain", support });
      const r = await postVote(p.invoiceId, support, signature);
      // v0.3: milestones and wind-downs are proposals too, not payments.
      const what = p.kind === "milestone" || p.kind === "windDown" ? "proposal" : "payment";
      setState({ id: p.invoiceId, busy: false, message: `Vote recorded. The ${what} is now ${r.state}.` });
      void proposals.refetch();
      void treasury.refetch();
    } catch (e) {
      setState({ id: p.invoiceId, busy: false, message: shortError(e) });
    }
  }

  if (proposals.isError) return <Notice tone="bad">The server did not answer: {String(proposals.error)}</Notice>;
  if (!proposals.data) return <LoadingState>Loading proposals…</LoadingState>;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Votes"
        subtitle="Bills over the monthly budget, milestones and wind-downs wait here. A vote counts by deposit. You sign; the server sends it and pays the gas."
      />
      {/* The deciding vote ends the Voting state, so its card leaves the list. Show its result here. */}
      {state?.message && !proposals.data.some((p) => p.invoiceId === state.id) && (
        <p role="status" className="rounded-xl bg-card px-4 py-3 font-medium text-foreground text-sm shadow-border">{state.message}</p>
      )}
      {proposals.data.length === 0 && (
        <Panel>
          <EmptyState icon={<Vote className="size-[18px]" />}>No payment is waiting for a vote.</EmptyState>
        </Panel>
      )}
      {proposals.data.map((p) => {
        const mine = state?.id === p.invoiceId ? state : null;
        return (
          <ProposalCard
            key={p.invoiceId}
            p={p}
            nowMs={nowMs}
            blocked={voteBlocker(p, {
              connected: !!c.address,
              rightChain: c.chainId === CHAIN_ID,
              chainId: CHAIN_ID,
              contribution: me.data ? BigInt(me.data.contribution.raw) : null,
              depositError: me.isError,
              nowMs,
            })}
            busy={mine?.busy ?? false}
            phase={mine?.phase ?? null}
            pendingSupport={mine?.support}
            message={mine?.message ?? null}
            onVote={(support) => void vote(p, support)}
          />
        );
      })}
      {treasury.data && <RecentlyDecided payments={treasury.data.payments} />}
    </div>
  );
}
