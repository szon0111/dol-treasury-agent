import { Check, Clock, X } from "lucide-react";
import { MICRO_LABEL, Panel, Spinner } from "@/components/portal";
import { Button } from "@/components/ui/button";
import { PhaseLabel, type Phase } from "../components/PhaseLabel";
import type { Proposal } from "../lib/api";
import { countdown, pct, shortAddr, usd } from "../lib/format";
import { VoteNotes } from "./VoteNotes";

/** A wind-down record carries only keccak256("WIND_DOWN") on-chain, so its text is the page's own, never the server's. */
export const WIND_DOWN_TEXT = "Wind down the treasury: stop all payments, and let each backer withdraw their share of what is left.";

interface Props {
  p: Proposal;
  nowMs: number;
  blocked: string | null;
  busy: boolean;
  /** While a vote runs: what it waits for, and which button was clicked. */
  phase?: Phase;
  pendingSupport?: boolean;
  message: string | null;
  onVote(support: boolean): void;
}

const KIND: Record<Proposal["kind"], { label: string; textLabel: string }> = {
  payment: { label: "Payment over the budget", textLabel: "Purpose, as written by the payee" },
  milestone: { label: "Milestone", textLabel: "Milestone, as written by the founder" },
  windDown: { label: "Wind-down", textLabel: "What the vote decides" },
};

export function ProposalCard({ p, nowMs, blocked, busy, phase = null, pendingSupport, message, onVote }: Props) {
  const yes = pct(p.yes, p.totalContributed);
  const no = pct(p.no, p.totalContributed);
  // A server from before v0.3 sends no kind: treat it as a payment.
  const kind = KIND[p.kind] ?? KIND.payment;
  return (
    <Panel className="overflow-hidden p-0 md:p-0">
      <div className="grid lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 p-5 md:p-6">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className={MICRO_LABEL}>{kind.label}</p>
              {p.kind === "windDown" ? (
                <p className="mt-1.5 font-semibold text-[22px] text-foreground leading-tight">Stop payments and return the money</p>
              ) : (
                <p className="mt-1.5 font-money font-semibold text-[30px] text-foreground leading-none">{usd(p.amount)}</p>
              )}
              {p.kind === "milestone" ? (
                <p className="mt-2 text-muted-foreground text-sm">Extra spending if approved</p>
              ) : p.kind !== "windDown" ? (
                <p className="mt-2 text-muted-foreground text-sm">
                  To <span className="font-mono text-foreground">{shortAddr(p.payee)}</span>
                </p>
              ) : null}
            </div>
            {nowMs > Date.parse(p.deadline) ? (
              <span className="inline-flex items-center rounded-full bg-muted px-2.5 py-1 font-semibold text-[12px] text-muted-foreground">Voting closed</span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 font-semibold text-[12px] text-primary">
                <Clock className="size-3.5" />
                <span className="font-money">{countdown(Date.parse(p.deadline), nowMs)} left</span>
              </span>
            )}
          </div>

          <div className="mt-4 border-border border-l-2 pl-3.5">
            <p className={MICRO_LABEL}>{kind.textLabel}</p>
            <p className="mt-1.5 whitespace-pre-wrap break-words text-foreground text-sm">{p.kind === "windDown" ? WIND_DOWN_TEXT : p.purpose}</p>
          </div>

          <VoteNotes notes={p.notes ?? []} />
        </div>

        <div className="border-border border-t bg-muted/40 p-5 md:p-6 lg:border-t-0 lg:border-l">
          <p className={MICRO_LABEL}>Tally, weighted by deposit</p>
          <div className="relative mt-4 flex h-3 overflow-hidden rounded-full bg-card shadow-border">
            <div className="bg-status-ok transition-[width] duration-500" style={{ width: `${yes}%` }} />
            <div className="ml-auto bg-destructive transition-[width] duration-500" style={{ width: `${no}%` }} />
            <div className="absolute inset-y-0 left-1/2 w-0.5 bg-foreground" aria-hidden />
          </div>
          <div className="mt-1 text-center font-medium text-[10.5px] text-muted-foreground">half</div>
          <div className="mt-2 flex justify-between font-money text-[13px]">
            <span className="text-status-ok-text">
              Yes {usd(p.yes)} ({yes}%)
            </span>
            <span className="text-destructive">
              No {usd(p.no)} ({no}%)
            </span>
          </div>
          <p className="mt-3 text-[11.5px] text-muted-foreground leading-snug">
            Passes when yes is more than half of {usd(p.totalContributed)}. Rejected when no reaches half, or at the deadline.
          </p>

          <div className="mt-5 grid grid-cols-2 gap-2">
            <Button className="bg-status-ok text-white hover:bg-status-ok/90" disabled={!!blocked || busy} onClick={() => onVote(true)}>
              <PhaseLabel phase={busy && pendingSupport === true ? (phase ?? "wallet") : null} idle={<><Check />Approve</>} />
            </Button>
            <Button variant="destructive" disabled={!!blocked || busy} onClick={() => onVote(false)}>
              <PhaseLabel phase={busy && pendingSupport === false ? (phase ?? "wallet") : null} idle={<><X />Reject</>} />
            </Button>
          </div>
          {busy && (
            <p role="status" className="mt-3 flex items-center gap-2 text-muted-foreground text-sm">
              <Spinner />
              Sign in your wallet. The server then sends the vote and pays the network fee…
            </p>
          )}
          {blocked && <p className="mt-3 text-muted-foreground text-sm">{blocked}</p>}
          {message && <p className="mt-3 font-medium text-foreground text-sm">{message}</p>}
        </div>
      </div>
    </Panel>
  );
}
