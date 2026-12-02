import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { LoadingState, MICRO_LABEL, Notice } from "@/components/portal";
import { chainLabel } from "../chains";
import { POLL_MS } from "../config";
import { getInvoice, getTreasury, type InvoiceRecord, type Treasury, type VoteNote } from "../lib/api";
import { shortAddr } from "../lib/format";

const REPO = "https://github.com/szon0111/dol-treasury-agent";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-3 border-border border-t py-7 md:grid-cols-[180px_1fr] md:gap-8">
      <h2 className="font-semibold text-foreground text-sm">{title}</h2>
      <div className="min-w-0 space-y-3">{children}</div>
    </section>
  );
}

/** A bordered table of short rows: the overview's main device (no long paragraphs). */
function Rows({ children }: { children: ReactNode }) {
  return <div className="divide-y divide-border overflow-hidden rounded-xl border border-border text-[13.5px]">{children}</div>;
}

function Row({ k, children, tone }: { k: ReactNode; children: ReactNode; tone?: "ok" | "warn" | "bad" }) {
  const color = tone === "ok" ? "text-status-ok-text" : tone === "warn" ? "text-status-warn-text" : tone === "bad" ? "text-destructive" : "text-foreground";
  return (
    <div className="grid gap-1 px-3.5 py-2.5 sm:grid-cols-[200px_1fr] sm:gap-4">
      <div className="text-muted-foreground">{k}</div>
      <div className={color}>{children}</div>
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-[12.5px] text-muted-foreground leading-relaxed">{children}</p>;
}

function TxLink({ hash, explorer }: { hash: string | null; explorer: string | null }) {
  if (!hash) return null;
  if (!explorer) return <span className="font-mono text-[12px] text-muted-foreground">{shortAddr(hash)}</span>;
  return (
    <a className="font-mono text-[12px] text-primary underline-offset-4 hover:underline" href={`${explorer}/tx/${hash}`} target="_blank" rel="noreferrer">
      {shortAddr(hash)}
    </a>
  );
}

function Step({ n, title, text, hash, explorer }: { n: number; title: string; text: string; hash: string | null; explorer: string | null }) {
  return (
    <div className="grid grid-cols-[20px_1fr_auto] gap-x-3 px-3.5 py-3">
      <span className="font-money text-muted-foreground text-xs leading-5">{n}</span>
      <div className="min-w-0">
        <p className="font-semibold text-foreground text-sm">{title}</p>
        <p className="text-[12.5px] text-muted-foreground">{text}</p>
      </div>
      <div className="pt-0.5">{hash ? <TxLink hash={hash} explorer={explorer} /> : <span className="text-[12px] text-muted-foreground">not yet</span>}</div>
    </div>
  );
}

/** The overview: what Dol is, as short rows. Every figure and hash is read live from the server. */
export function AboutView({ t, latestPaid, latestNote }: { t: Treasury; latestPaid: InvoiceRecord | null; latestNote: VoteNote | null }) {
  const net = chainLabel(t.chainId);
  const rec = latestPaid?.record;
  const count = (st: string) => t.payments.filter((p) => p.status === st).length;
  return (
    <article className="rounded-2xl bg-card px-5 shadow-border md:px-10">
      <header className="py-8 md:py-12">
        <p className={MICRO_LABEL}>Dol · overview</p>
        <h1 className="mt-3 max-w-3xl text-balance font-heading text-[28px] text-foreground leading-[1.15] md:text-[36px]">
          An agent that spends other people's money.{" "}
          <br className="hidden sm:block" />
          It cannot spend more than they allow.
        </h1>
        <p className="mt-4 max-w-2xl text-pretty text-[15px] text-muted-foreground leading-relaxed">
          Backers fund a contract. The founder's agent pays vendor agents from it through HSP. Small bills go out at once; large bills wait for a vote weighted by deposit.
        </p>
        <div className="mt-6 flex flex-wrap gap-x-5 gap-y-2 font-medium text-sm">
          <a className="text-primary underline-offset-4 hover:underline" href="/">
            Open the treasury
          </a>
          <a className="text-primary underline-offset-4 hover:underline" href="/vote">
            See the votes
          </a>
          <a className="text-primary underline-offset-4 hover:underline" href={REPO} target="_blank" rel="noreferrer">
            Read the code
          </a>
        </div>
      </header>

      <Section title="The rule">
        <Rows>
          <Row k={<>Up to {t.monthlyBudget.usd} USD a month</>} tone="ok">
            Paid at once
          </Row>
          <Row k="Above the budget">Paid only if more than half of the deposits approve</Row>
          <Row k="Half say no, or the deadline passes" tone="bad">
            Rejected; nothing moves
          </Row>
        </Rows>
        <Note>
          Backers deposited {t.totalContributed.usd} USD. Nobody can change the budget or the weights after the start. The contract has no admin.
        </Note>
      </Section>

      <Section title="The newest payment">
        {!latestPaid || !rec ? (
          <p className="text-muted-foreground text-sm">No payment yet.</p>
        ) : (
          <>
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-money font-semibold text-[20px] text-foreground">{latestPaid.amountUsd} USD</span>
              <span className="font-medium text-sm text-status-ok-text">paid</span>
              <span className="text-[12.5px] text-muted-foreground">to {shortAddr(latestPaid.payee)}</span>
            </p>
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
              <Step n={1} title="Request" text="The invoice is written to the contract." hash={rec.requestTxHash} explorer={net.explorer} />
              <Step n={2} title="Release" text="The contract sends exactly HSP's quote to the agent wallet." hash={rec.releaseTxHash} explorer={net.explorer} />
              <Step n={3} title="HSP payment" text={rec.attributionVerified === true ? "HSP pays the vendor, attribution verified." : "HSP pays the vendor."} hash={rec.paymentTxHash} explorer={net.explorer} />
              <Step n={4} title="Settlement" text="The contract records it after the vendor's balance rose." hash={rec.settleTxHash} explorer={net.explorer} />
            </div>
            <a className="inline-block font-medium text-primary text-sm underline-offset-4 hover:underline" href={`/payments/${latestPaid.invoiceId}`}>
              Open the full record
            </a>
          </>
        )}
      </Section>

      <Section title="So far">
        <ul aria-label="So far" className="grid grid-cols-3 divide-x divide-border overflow-hidden rounded-xl border border-border text-center">
          {(
            [
              [count("paid"), "paid"],
              [count("rejected"), "rejected"],
              [count("voting"), "waiting for a vote"],
            ] as const
          ).map(([n, label]) => (
            <li key={label} className="px-2 py-3">
              <span className="block font-money font-semibold text-[20px] text-foreground">{n}</span>
              <span className="block text-[12px] text-muted-foreground">{label}</span>
            </li>
          ))}
        </ul>
        <Note>All on live HSP. Every payment has a public record.</Note>
      </Section>

      <Section title="Who votes">
        <Rows>
          <Row k="A backer">Votes in a wallet. The vote counts by deposit.</Row>
          <Row k="A backer's agent">Votes for the backer as a delegate, under a written mandate. Reads each invoice as untrusted data and signs a reason.</Row>
          <Row k="The founder's agent">Requests and pays. It cannot pass a vote.</Row>
        </Rows>
        {latestNote?.reason && (
          <blockquote className="border-border border-l-2 pl-3.5 text-[13.5px]">
            <p className="text-foreground">{latestNote.reason}</p>
            <p className="mt-1 text-muted-foreground text-xs">
              {latestNote.agent ?? shortAddr(latestNote.voter)}, voted {latestNote.support ? "yes" : "no"}
            </p>
          </blockquote>
        )}
      </Section>

      <Section title="Where it runs">
        <Rows>
          <Row k="Network">{net.name}</Row>
          <Row k="Contract">
            {net.explorer ? (
              <a className="text-primary underline-offset-4 hover:underline" href={`${net.explorer}/address/${t.treasury}#code`} target="_blank" rel="noreferrer">
                verified on Etherscan
              </a>
            ) : (
              <span className="font-mono text-[12px]">{shortAddr(t.treasury)}</span>
            )}
          </Row>
          <Row k="Payments">HSP, with a test USDC that has a public faucet</Row>
          <Row k="HashKey Chain" tone="warn">
            Not yet on HashKey Chain: HSP's USDC there has no faucet
          </Row>
        </Rows>
      </Section>

      <Section title="New in v0.3">
        <Rows>
          <Row k="Delegation">A backer names a delegate, such as an agent with its own key, to vote with the backer's weight.</Row>
          <Row k="Wind-down">Backers can vote to stop all payments; each backer then withdraws a share.</Row>
          <Row k="Returns">Anyone can pay returns in; each backer claims a part by deposit.</Row>
          <Row k="Milestones">The founder asks for extra spending; the backers vote on it.</Row>
        </Rows>
      </Section>

      <Section title="What it does not do yet">
        <Rows>
          <Row k="Payee choice">Inside the budget, the agent chooses the payee.</Row>
          <Row k="Agent wallet">The agent wallet holds one payment between the release and HSP's payment.</Row>
        </Rows>
      </Section>
    </article>
  );
}

export function AboutPage() {
  const t = useQuery({ queryKey: ["treasury"], queryFn: getTreasury, refetchInterval: POLL_MS });
  const newestPaid = t.data?.payments.find((p) => p.status === "paid") ?? null;
  const rec = useQuery({ queryKey: ["invoice", newestPaid?.invoiceId], queryFn: () => getInvoice(newestPaid!.invoiceId), enabled: !!newestPaid });
  if (t.isError) return <Notice tone="bad">The server did not answer: {String(t.error)}</Notice>;
  if (!t.data) return <LoadingState>Loading…</LoadingState>;
  const note = t.data.payments.flatMap((p) => p.votes ?? []).find((n) => n.reason) ?? null;
  return <AboutView t={t.data} latestPaid={rec.data ?? null} latestNote={note} />;
}
