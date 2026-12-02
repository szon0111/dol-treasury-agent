import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { LoadingState, MICRO_LABEL, Notice, Panel, Spinner, StatusPill, type Tone } from "@/components/portal";
import { chainLabel } from "../chains";
import { POLL_MS } from "../config";
import { getInvoice, getTreasury, type InvoiceRecord } from "../lib/api";
import { shortAddr } from "../lib/format";

const TONE: Record<string, Tone> = { paid: "ok", rejected: "bad", stuck: "bad", failed: "bad", voting: "info", approved: "info", paying: "warn" };

function Tx({ hash, explorer }: { hash: string | null; explorer: string | null }) {
  if (!hash) return <p className="text-[12px] text-muted-foreground">Not yet.</p>;
  if (!explorer) return <p className="font-mono text-[12px]">{shortAddr(hash)}</p>;
  return (
    <a className="inline-flex items-center gap-1 font-mono text-[12px] text-primary underline-offset-4 hover:underline" href={`${explorer}/tx/${hash}`} target="_blank" rel="noreferrer">
      {shortAddr(hash)}
      <ArrowUpRight aria-hidden className="size-3" />
    </a>
  );
}

/** One row of the record: number, what happened, and its transaction on the right (as on the Overview). */
function Step({ n, title, waiting, hash, explorer, children }: { n: number; title: string; waiting?: boolean; hash?: string | null; explorer?: string | null; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[20px_1fr] gap-x-3 px-4 py-3.5 sm:grid-cols-[20px_1fr_auto]">
      <span className="pt-0.5 font-money text-muted-foreground text-xs leading-5">{n}</span>
      <div className="min-w-0">
        <h3 className="flex items-center gap-2 font-semibold text-foreground text-sm">
          {title}
          {waiting && (
            <span role="status" aria-label={`Waiting for ${title}`}>
              <Spinner className="size-3.5 text-muted-foreground" />
            </span>
          )}
        </h3>
        <div className="mt-0.5 space-y-1.5">{children}</div>
      </div>
      {hash !== undefined && (
        <div className="col-start-2 mt-1 sm:col-start-3 sm:mt-0 sm:pt-0.5 sm:text-right">
          <Tx hash={hash} explorer={explorer ?? null} />
        </div>
      )}
    </li>
  );
}

/** One payment, from the invoice to the settlement, with the real hash of each step. */
export function PaymentRecordView({ r, explorer, live }: { r: InvoiceRecord; explorer: string | null; live: boolean }) {
  const rec = r.record;
  const rejected = rec.state === "Rejected";
  const voted = r.votes.length > 0 || rec.state === "Voting" || rejected;
  // The step the payment is waiting on now, if it is still moving.
  const moving = !["paid", "rejected", "failed", "stuck"].includes(r.status);
  const next = !moving ? null : rec.state === "Voting" ? "Vote" : !rec.releaseTxHash ? "Release" : !rec.paymentTxHash ? "HSP payment" : !rec.settleTxHash ? "Settlement" : null;
  return (
    <div className="space-y-5">
      <a href="/" className="text-muted-foreground text-sm hover:text-foreground">
        ← Treasury
      </a>
      <section className="rounded-2xl bg-card p-5 shadow-border md:p-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className={MICRO_LABEL}>Payment record</p>
            <p className="mt-2 font-money font-semibold text-[40px] text-foreground leading-none tracking-tight">{r.amountUsd} USD</p>
            <p className="mt-2 text-muted-foreground text-sm">
              To <span className="font-mono text-foreground">{shortAddr(r.payee)}</span> · invoice <span className="font-mono">{shortAddr(r.invoiceId)}</span>
            </p>
          </div>
          <StatusPill tone={TONE[r.status] ?? "muted"}>{r.status}</StatusPill>
        </div>
        <div className="mt-5 border-border border-l-2 pl-3.5">
          <p className={MICRO_LABEL}>Purpose, as written by the payee</p>
          <p className="mt-1 whitespace-pre-wrap break-words text-foreground text-sm">{r.purpose}</p>
        </div>
      </section>

      <Panel title="The record">
        <ol className="divide-y divide-border overflow-hidden rounded-xl border border-border">
          <Step n={1} title="Request" hash={rec.requestTxHash} explorer={explorer}>
            <p className="text-[12.5px] text-muted-foreground">The invoice is written to the treasury contract.</p>
          </Step>
          <Step n={2} title="Vote" waiting={next === "Vote"}>
            {!voted ? (
              <p className="text-[12.5px] text-muted-foreground">Inside the monthly budget: approved with no vote.</p>
            ) : (
              <>
                <p className="font-money text-foreground text-sm">
                  Yes {rec.yes.usd} USD · No {rec.no.usd} USD of {rec.totalContributed.usd} USD
                </p>
                <div className="divide-y divide-border">
                  {r.votes.map((v) => (
                    <div key={v.txHash} className="py-2.5 first:pt-1.5">
                      <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                        <span className="font-semibold text-foreground">{v.agent ?? shortAddr(v.voter)}</span>
                        <span className={v.support ? "font-semibold text-status-ok-text" : "font-semibold text-destructive"}>Voted {v.support ? "yes" : "no"}</span>
                        <span className="font-money text-muted-foreground text-xs">weight {v.weight.usd} USD</span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap break-words text-foreground text-sm">{v.reason ?? "Voted in a wallet. No reason given."}</p>
                      <Tx hash={v.txHash} explorer={explorer} />
                    </div>
                  ))}
                </div>
              </>
            )}
          </Step>
          {rejected ? (
            <Step n={3} title="Outcome">
              <p className="text-foreground text-sm">Rejected. Nothing left the treasury.</p>
            </Step>
          ) : (
            <>
              <Step n={3} title="Release" waiting={next === "Release"} hash={rec.releaseTxHash} explorer={explorer}>
                <p className="text-[12.5px] text-muted-foreground">The contract sends exactly HSP's quoted amount to the agent wallet.</p>
                {rec.releaseTxHash && <p className="font-money text-foreground text-sm">{rec.releasedAmount.usd} USD released</p>}
              </Step>
              <Step n={4} title="HSP payment" waiting={next === "HSP payment"} hash={rec.paymentTxHash} explorer={explorer}>
                <p className="text-[12.5px] text-muted-foreground">The agent signs; HSP's gateway pays the vendor.</p>
                {live && rec.attributionVerified === true && <p className="text-sm text-status-ok-text">HSP verified the attribution.</p>}
              </Step>
              <Step n={5} title={rec.returnTxHash ? "Returned" : "Settlement"} waiting={next === "Settlement"} hash={rec.returnTxHash ?? rec.settleTxHash} explorer={explorer}>
                <p className="text-[12.5px] text-muted-foreground">
                  {rec.returnTxHash ? "HSP did not pay; the agent returned the funds to the treasury." : "The contract records the payment after checking the vendor's balance."}
                </p>
              </Step>
            </>
          )}
        </ol>
      </Panel>
    </div>
  );
}

export function PaymentPage() {
  const { id } = useParams({ from: "/payments/$id" });
  const r = useQuery({ queryKey: ["invoice", id], queryFn: () => getInvoice(id), refetchInterval: POLL_MS });
  const t = useQuery({ queryKey: ["treasury"], queryFn: getTreasury, refetchInterval: POLL_MS });
  if (r.isError) return <Notice tone="bad">{String(r.error)}</Notice>;
  if (!r.data || !t.data) return <LoadingState>Loading the payment record…</LoadingState>;
  return <PaymentRecordView r={r.data} explorer={chainLabel(t.data.chainId).explorer} live={t.data.hspMode === "live"} />;
}
