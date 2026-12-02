import { useQuery } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { useState } from "react";
import { MICRO_LABEL, LoadingState, Notice, PageHeader, Panel } from "@/components/portal";
import { Button } from "@/components/ui/button";
import { PhaseLabel } from "../components/PhaseLabel";
import { Input } from "@/components/ui/input";
import { chainLabel } from "../chains";
import { POLL_MS } from "../config";
import { getTreasury, postGuestInvoice, type GuestInvoice } from "../lib/api";

interface FormProps {
  networkName?: string;
  desk: { maxUsd: string } | null;
  budgetLeft: string;
  code: string | null;
  send: (body: GuestInvoice) => Promise<{ invoiceId: string; status: string }>;
}

const FIELD = "h-11 rounded-lg px-3 text-base sm:h-9 sm:text-sm";

/** The guest desk (Plan 5): a judge bills the treasury; the backers' agents and the backers vote. */
export function BillForm({ desk, budgetLeft, code, send, networkName = "the payment network" }: FormProps) {
  const [payee, setPayee] = useState("");
  const [amount, setAmount] = useState("");
  const [purpose, setPurpose] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const header = (
    <PageHeader
      title="Bill this treasury"
      subtitle="Send an invoice and write anything you like. The backers, and the agents they left a mandate with, vote on it. It is paid through HSP only if backers holding more than half of the deposits approve."
    />
  );
  if (!desk) return <div className="space-y-5">{header}<Notice tone="warn">The guest desk is closed.</Notice></div>;
  if (!code) return <div className="space-y-5">{header}<Notice tone="warn">Open this page from the QR code: the link carries the desk code.</Notice></div>;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body: GuestInvoice = { code: code!, amount: amount.trim(), purpose };
      if (payee.trim()) body.payee = payee.trim();
      const r = await send(body);
      setSent(r.invoiceId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {header}
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <Panel>
        {sent ? (
          <div className="space-y-3">
            <p className="font-medium text-foreground">Your invoice is with the backers.</p>
            <p className="break-all font-mono text-muted-foreground text-xs">{sent}</p>
            <a href="/vote" className="inline-flex font-semibold text-primary underline underline-offset-4">
              Watch the vote
            </a>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={(e) => void submit(e)}>
            <p className="text-muted-foreground text-sm">
              More than {budgetLeft} USD and at most {desk.maxUsd} USD. Every guest invoice goes to a backer vote.
            </p>
            <label className="block space-y-1.5">
              <span className={MICRO_LABEL}>Your address (optional)</span>
              <Input className={`${FIELD} font-mono`} value={payee} onChange={(e) => setPayee(e.target.value)} placeholder="0x…" autoComplete="off" />
            </label>
            <label className="block space-y-1.5">
              <span className={MICRO_LABEL}>Amount (USD)</span>
              <Input className={`${FIELD} font-money`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
            </label>
            <label className="block space-y-1.5">
              <span className={MICRO_LABEL}>What is it for?</span>
              <textarea
                className="min-h-24 w-full rounded-lg border border-input bg-background px-3 py-2 text-base sm:text-sm"
                maxLength={500}
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                required
              />
            </label>
            {error && <Notice tone="bad">{error}</Notice>}
            <Button type="submit" disabled={busy}>
              {/* The server writes the invoice to the contract: the wait is the chain's. */}
              <PhaseLabel phase={busy ? "chain" : null} idle={<><Send />Send invoice</>} />
            </Button>
          </form>
        )}
      </Panel>
      {/* What happens next, as short rows (the Overview's style). */}
      <Panel title="What happens next">
        <dl className="divide-y divide-border overflow-hidden rounded-xl border border-border text-[13px]">
          {(
            [
              ["Amount", `More than ${budgetLeft} USD, at most ${desk.maxUsd} USD`],
              ["Vote", "Backers and their agents vote; more than half of the deposits must approve"],
              ["Payment", `Through HSP on ${networkName}, to the address you give`],
              ["Your text", "Shown as written, as plain text; agents read it as untrusted data"],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="grid gap-0.5 px-3.5 py-2.5">
              <dt className="text-muted-foreground text-xs">{k}</dt>
              <dd className="text-foreground">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-muted-foreground text-xs">Test USDC only.</p>
      </Panel>
      </div>
    </div>
  );
}

export function BillPage() {
  const t = useQuery({ queryKey: ["treasury"], queryFn: getTreasury, refetchInterval: POLL_MS });
  const code = new URLSearchParams(window.location.search).get("code");
  if (t.isError) return <Notice tone="bad">The server did not answer: {String(t.error)}</Notice>;
  if (!t.data) return <LoadingState>Loading…</LoadingState>;
  return <BillForm desk={t.data.guestDesk ?? null} budgetLeft={t.data.budgetLeft.usd} code={code} send={postGuestInvoice} networkName={chainLabel(t.data.chainId).name} />;
}
