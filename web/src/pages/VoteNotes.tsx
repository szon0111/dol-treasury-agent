import { MICRO_LABEL, Panel } from "@/components/portal";
import type { Payment, VoteNote } from "../lib/api";
import { shortAddr } from "../lib/format";

/** Reasons and mandates are model or user text: plain text only, never HTML. */
export function VoteNotes({ notes }: { notes: VoteNote[] }) {
  if (notes.length === 0) return null;
  return (
    <div className="mt-6">
      <p className={MICRO_LABEL}>Votes with reasons</p>
      <div className="mt-2 divide-y divide-border">
        {notes.map((n) => (
          <article key={n.txHash} className="py-3 first:pt-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
              <span className="font-semibold text-foreground">{n.agent ?? shortAddr(n.voter)}</span>
              {n.delegate && <span className="text-muted-foreground text-xs">by delegate {shortAddr(n.delegate)}</span>}
              <span className={n.support ? "font-semibold text-status-ok-text" : "font-semibold text-destructive"}>Voted {n.support ? "yes" : "no"}</span>
              <span className="ml-auto font-mono text-[10.5px] text-muted-foreground">{shortAddr(n.txHash)}</span>
            </div>
            {n.reason && <p className="mt-1 whitespace-pre-wrap break-words text-foreground text-sm leading-relaxed">{n.reason}</p>}
            {n.mandate && (
              <details className="mt-1.5">
                <summary className="cursor-pointer select-none text-[12px] text-muted-foreground underline-offset-4 marker:content-none hover:underline">Mandate</summary>
                <p className="mt-1 whitespace-pre-wrap break-words text-muted-foreground text-xs leading-relaxed">Mandate: {n.mandate}</p>
              </details>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}

const DECIDED: Record<string, string> = { rejected: "Rejected", paid: "Paid", approved: "Approved", paying: "Paying" };

/** The deciding vote ends Voting, so a proposal leaves /proposals. Its reasons stay readable here. */
export function RecentlyDecided({ payments }: { payments: Payment[] }) {
  const done = payments.filter((p) => p.status in DECIDED && (p.votes?.length ?? 0) > 0).slice(0, 3);
  if (done.length === 0) return null;
  return (
    <Panel title="Recently decided">
      <div className="space-y-5">
        {done.map((p) => (
          <div key={p.invoiceId}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-money font-semibold text-foreground">{p.amountUsd} USD</span>
              <span className={p.status === "rejected" ? "font-semibold text-destructive text-sm" : "font-semibold text-status-ok-text text-sm"}>{DECIDED[p.status]}</span>
            </div>
            <p className="mt-1 whitespace-pre-wrap break-words text-muted-foreground text-sm">{p.purpose}</p>
            <VoteNotes notes={p.votes ?? []} />
          </div>
        ))}
      </div>
    </Panel>
  );
}
