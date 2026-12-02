import { ArrowDownToLine, ArrowUpFromLine, ArrowUpRight, Coins, Lock, Play, Receipt } from "lucide-react";
import { createContext, useContext, useState } from "react";
import { PhaseLabel, type Phase } from "../components/PhaseLabel";
import { type Address, getAddress, isAddress, isAddressEqual, zeroAddress } from "viem";
import { EmptyState, MICRO_LABEL, Notice, Panel, Spinner, StatusPill, type Tone } from "@/components/portal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { Backer, Payment, Treasury } from "../lib/api";
import { chainLabel } from "../chains";
import { countdown, parseUsdInput, pct, shortAddr, usd } from "../lib/format";

export interface TreasuryActions {
  mint(): void;
  deposit(raw: bigint): Promise<boolean> | void;
  withdraw(): void;
  closeFunding(): void;
  start(): void;
  // v0.3
  setDelegate(delegate: Address): Promise<boolean> | void;
  revokeDelegate(): void;
  claimReturns(): void;
  proposeWindDown(): void;
  exit(): void;
  payReturns(raw: bigint): Promise<boolean> | void;
  proposeMilestone(raw: bigint, text: string): Promise<boolean> | void;
}

interface Props {
  phase?: Phase;
  t: Treasury;
  me: Backer | null;
  nowMs: number;
  busy: string | null;
  error: string | null;
  actions: TreasuryActions | null;
  chainWarning: string | null;
}

const PHASE: Record<Treasury["phase"], { text: string; tone: Tone }> = {
  Funding: { text: "Funding is open", tone: "info" },
  Closing: { text: "Funding is closed", tone: "warn" },
  Operating: { text: "Operating", tone: "ok" },
  WoundDown: { text: "Wound down", tone: "bad" },
};

const START_MARGIN_MS = 5_000;

/** One figure in the ledger header: label, amount, one line of context. */
function Figure({ label, value, note, children, className }: { label: string; value: string; note: React.ReactNode; children?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0 py-3 lg:px-5 lg:first:pl-0 lg:last:pr-0", className)}>
      <dt className={MICRO_LABEL}>{label}</dt>
      <dd className="mt-2 break-words font-money font-semibold text-[22px] text-foreground leading-none tracking-tight">{value}</dd>
      {children}
      <dd className="mt-2 text-[12px] text-muted-foreground">{note}</dd>
    </div>
  );
}

/** The treasury as a ledger: what it holds, the rule in one sentence with real figures, then the books. */
function Ledger({ t }: { t: Treasury }) {
  const phase = PHASE[t.phase];
  const net = chainLabel(t.chainId);
  return (
    <section className="rounded-2xl bg-card p-5 shadow-border md:p-7">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h1 className="font-heading text-xl text-foreground">Dol treasury</h1>
        <p className="text-[12.5px] text-muted-foreground">
          <span className={phase.tone === "ok" ? "font-medium text-status-ok-text" : "font-medium text-foreground"}>{phase.text}</span>
          {" on "}
          {net.name} · <span className="font-mono">{shortAddr(t.treasury)}</span>
        </p>
      </div>

      <div className="mt-6 grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] md:items-end">
        <div>
          <p className={MICRO_LABEL}>Treasury balance</p>
          {/* v0.3: spendable = token balance minus the returns held for backers. */}
          <p className="mt-2 break-words font-money font-semibold text-[44px] text-foreground leading-none tracking-tight md:text-[56px]">{usd(t.spendable)}</p>
          <p className="mt-3 text-muted-foreground text-sm">
            Backers deposited <span className="font-money text-foreground">{usd(t.totalContributed)}</span>.
          </p>
        </div>
        <p className="max-w-md text-pretty text-[15px] text-foreground/85 leading-relaxed md:justify-self-end">
          Bills up to <span className="font-money text-foreground">{usd(t.monthlyBudget)}</span> a month go out at once. A larger bill is paid only if backers
          holding more than half of the deposits approve it. Payments settle through HSP.
        </p>
      </div>

      <dl className="mt-7 grid grid-cols-2 gap-x-4 border-border border-t pt-4 sm:grid-cols-3 sm:pt-5 lg:grid-cols-[1.4fr_1fr_1fr_1fr_1fr] lg:gap-x-0 lg:divide-x lg:divide-border">
        <Figure className="col-span-2 sm:col-span-1" label="Budget left" value={usd(t.budgetLeft)} note={<>of {usd(t.monthlyBudget)} this period</>}>
          <dd className="mt-3 h-1 rounded-full bg-muted">
            <div className="h-1 rounded-full bg-primary transition-[width] duration-500" style={{ width: `${pct(t.budgetLeft, t.monthlyBudget)}%` }} />
          </dd>
        </Figure>
        <Figure label="Spent this period" value={usd(t.spentThisPeriod)} note="Votes do not count" />
        <Figure label="Agent wallet" value={usd(t.agentWalletBalance)} note="During a payment" />
        <Figure label="Returns held" value={usd(t.returnsHeld)} note="For backers to claim" />
        <Figure label="Milestone budget" value={usd(t.milestoneBudget)} note="Unlocked by a vote" />
      </dl>
    </section>
  );
}

/** Which action is running and what it waits for; each action's button reads it. */
const TxState = createContext<{ busy: string | null; phase: Phase }>({ busy: null, phase: null });

/** A button label that turns into a spinner and the phase while its own action runs. */
function Busy({ k, children }: { k: string; children: React.ReactNode }) {
  const tx = useContext(TxState);
  return <PhaseLabel phase={tx.busy === k ? (tx.phase ?? "wallet") : null} idle={children} />;
}

export function TreasuryView({ t, me, nowMs, busy, phase = null, error, actions, chainWarning }: Props) {
  // 5 s margin: the wallet estimates gas against a block that can be a few seconds old (NoticeNotOver).
  const startableAt = t.closedAt ? Date.parse(t.closedAt) + t.noticePeriod * 1000 + START_MARGIN_MS : null;
  return (
    <TxState.Provider value={{ busy, phase }}>
    <div className="space-y-5">
      {t.banner && <Notice tone="warn">{t.banner}</Notice>}
      {chainWarning && <Notice tone="bad">{chainWarning}</Notice>}
      {t.phase === "WoundDown" && <Notice tone="warn">Wound down: no new payments. Each backer can withdraw their share.</Notice>}

      <p className="text-muted-foreground text-sm">
        New here?{" "}
        <a href="/about" className="font-medium text-primary underline-offset-4 hover:underline">
          Read the overview
        </a>
        .
      </p>

      <Ledger t={t} />

      <Panel title="Your position">
        {t.phase === "Closing" && startableAt !== null && (
          <p className="mb-3 text-muted-foreground text-sm">
            Deposits are closed. Operations can start in <span className="font-money">{countdown(startableAt, nowMs)}</span>. Until then every backer can withdraw.
          </p>
        )}
        {!me || !actions ? (
          <p className="text-muted-foreground text-sm leading-relaxed">Connect a wallet to deposit or vote. A backer's vote counts in proportion to the deposit.</p>
        ) : (
          <Position t={t} me={me} nowMs={nowMs} startableAt={startableAt} busy={busy} actions={actions} />
        )}
        {error && <p className="mt-3 text-destructive text-sm">{error}</p>}
      </Panel>

      <Panel title="Payments" subtitle={t.payments.length > 0 ? `${t.payments.length} most recent` : undefined}>
        {t.payments.length === 0 ? (
          <EmptyState icon={<Receipt className="size-[18px]" />}>No invoices yet.</EmptyState>
        ) : (
          <Payments rows={t.payments} explorer={chainLabel(t.chainId).explorer} live={t.hspMode === "live"} nowMs={nowMs} />
        )}
      </Panel>
    </div>
    </TxState.Provider>
  );
}

function Position({ t, me, nowMs, startableAt, busy, actions }: { t: Treasury; me: Backer; nowMs: number; startableAt: number | null; busy: string | null; actions: TreasuryActions }) {
  const hasDeposit = BigInt(me.contribution.raw) > 0n;
  // WoundDown is after the start: the plain withdraw is gone, exit() takes its place.
  const beforeStart = t.phase === "Funding" || t.phase === "Closing";
  const afterStart = t.phase === "Operating" || t.phase === "WoundDown";
  const wound = t.phase === "WoundDown";
  const windDownOpen = t.windDown?.state === "Voting";
  // start() reverts with NothingDeposited when no backer has deposited.
  const anyDeposit = BigInt(t.totalContributed.raw) > 0n;
  const canStart = anyDeposit && startableAt !== null && nowMs >= startableAt;
  const noticeOver = startableAt !== null && nowMs >= startableAt;
  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-4 sm:flex sm:gap-10">
        <div>
          <dt className={MICRO_LABEL}>Your deposit</dt>
          <dd className="mt-1.5 font-money font-semibold text-foreground">{usd(me.contribution)}</dd>
        </div>
        <div>
          <dt className={MICRO_LABEL}>Your wallet</dt>
          <dd className="mt-1.5 font-money font-semibold text-foreground">{usd(me.tokenBalance)}</dd>
        </div>
      </dl>

      {t.phase === "Funding" && <DepositForm decimals={t.decimals} disabled={!!busy} onDeposit={actions.deposit} />}

      <div className="flex flex-wrap gap-2">
        {t.phase === "Funding" && t.canMint && (
          <Button variant="outline" disabled={!!busy} onClick={actions.mint}>
            <Busy k="get test USD">
              <Coins />
              Get 100 test USD
            </Busy>
          </Button>
        )}
        {beforeStart && hasDeposit && (
          <Button variant="outline" disabled={!!busy} onClick={actions.withdraw}>
            <Busy k="withdraw">
              <ArrowUpFromLine />
              Withdraw {usd(me.contribution)}
            </Busy>
          </Button>
        )}
        {me.isFounder && t.phase === "Funding" && (
          <Button disabled={!!busy} onClick={actions.closeFunding}>
            <Busy k="close funding">
              <Lock />
              Close funding
            </Busy>
          </Button>
        )}
        {me.isFounder && t.phase === "Closing" && (
          <Button disabled={!!busy || !canStart} onClick={actions.start}>
            <Busy k="start">
              <Play />
              {noticeOver ? "Start operations" : `Start operations in ${countdown(startableAt ?? 0, nowMs)}`}
            </Busy>
          </Button>
        )}
      </div>
      {me.isFounder && t.phase === "Closing" && !anyDeposit && (
        <p className="text-muted-foreground text-sm">Nobody has deposited, so operations cannot start.</p>
      )}
      {t.phase === "Operating" && <p className="text-muted-foreground text-sm">Backers cannot withdraw after the start. Their weights are fixed.</p>}

      <div className="grid gap-3 md:grid-cols-2">
        {wound && hasDeposit && (
          <Group title="Wind-down">
            <dl className="grid grid-cols-2 gap-4">
              <Amount label="Your share" value={me.exitable} />
              {BigInt(me.exited.raw) > 0n && <Amount label="Already withdrawn" value={me.exited} />}
            </dl>
            <Button disabled={!!busy || BigInt(me.exitable.raw) === 0n} onClick={actions.exit}>
              <Busy k="withdraw my share">Withdraw my share</Busy>
            </Button>
          </Group>
        )}

        {afterStart && hasDeposit && (
          <Group title="Returns">
            <dl>
              <Amount label="Claimable returns" value={me.claimableReturns} />
            </dl>
            <Button variant="outline" disabled={!!busy || BigInt(me.claimableReturns.raw) === 0n} onClick={actions.claimReturns}>
              <Busy k="claim returns">Claim returns</Busy>
            </Button>
          </Group>
        )}

        {hasDeposit && (
          <Group title="Your vote">
            {me.delegate ? (
              <p className="text-sm">
                Your delegate is <span className="font-mono">{shortAddr(me.delegate)}</span>. It votes with your weight unless you vote first.
              </p>
            ) : (
              <p className="text-muted-foreground text-sm">You vote yourself. You can name another wallet to vote with your weight.</p>
            )}
            <DelegateForm self={me.address} disabled={!!busy} onDelegate={actions.setDelegate} />
            {me.delegate && (
              <Button variant="outline" disabled={!!busy} onClick={actions.revokeDelegate}>
                <Busy k="revoke delegate">Revoke delegate</Busy>
              </Button>
            )}
          </Group>
        )}

        {t.phase === "Operating" && hasDeposit && (
          <Group title="Wind-down">
            <p className="text-muted-foreground text-sm">
              Ask the backers to stop all payments and return the money. It needs more than half of the deposits to approve.
            </p>
            <Button variant="outline" disabled={!!busy || windDownOpen} onClick={actions.proposeWindDown}>
              <Busy k="propose wind-down">Propose wind-down</Busy>
            </Button>
            {windDownOpen && <p className="text-muted-foreground text-sm">A wind-down vote is open. See Votes.</p>}
          </Group>
        )}

        {afterStart && (
          <Group title="Pay returns">
            <p className="text-muted-foreground text-sm">Anyone can pay returns. They are shared by deposit, and each backer claims their part.</p>
            <AmountForm label="Returns in USD" button="Pay returns" placeholder="10" decimals={t.decimals} disabled={!!busy} onSubmit={actions.payReturns} />
          </Group>
        )}

        {me.isFounder && t.phase === "Operating" && (
          <Group title="Milestone">
            <p className="text-muted-foreground text-sm">Ask the backers to unlock extra spending. It needs more than half of the deposits to approve.</p>
            <MilestoneForm decimals={t.decimals} disabled={!!busy} onPropose={actions.proposeMilestone} />
          </Group>
        )}
      </div>
    </div>
  );
}

/** One titled block of actions inside "Your position". */
function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border border-border p-4">
      <h3 className="font-semibold text-[13px] text-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Amount({ label, value }: { label: string; value: Treasury["spendable"] }) {
  return (
    <div>
      <dt className={MICRO_LABEL}>{label}</dt>
      <dd className="mt-1.5 font-money font-semibold text-foreground">{usd(value)}</dd>
    </div>
  );
}

const FIELD = "mt-1.5 h-11 rounded-lg px-3 text-base sm:h-9 sm:text-sm";

function DepositForm({ decimals, disabled, onDeposit }: { decimals: number; disabled: boolean; onDeposit(raw: bigint): Promise<boolean> | void }) {
  return (
    <AmountForm label="Amount in USD" button="Deposit" icon={<ArrowDownToLine />} placeholder="50" decimals={decimals} disabled={disabled} onSubmit={onDeposit} />
  );
}

/** A USD amount and one button. The field clears only when the wallet and the chain confirmed the transaction. */
function AmountForm({
  label,
  button,
  icon,
  placeholder,
  decimals,
  disabled,
  onSubmit,
}: {
  label: string;
  button: string;
  icon?: React.ReactNode;
  placeholder: string;
  decimals: number;
  disabled: boolean;
  onSubmit(raw: bigint): Promise<boolean> | void;
}) {
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const raw = parseUsdInput(text, decimals);
        setInvalid(raw === null);
        if (raw === null) return;
        const sent = onSubmit(raw);
        if (sent instanceof Promise) void sent.then((ok) => ok && setText(""));
      }}
    >
      <label className="block">
        <span className={MICRO_LABEL}>{label}</span>
        <Input
          className={cn(FIELD, "w-40 font-money sm:w-44")}
          inputMode="decimal"
          placeholder={placeholder}
          value={text}
          aria-invalid={invalid || undefined}
          onChange={(e) => setText(e.target.value)}
          aria-label={label}
        />
      </label>
      <Button type="submit" disabled={disabled}>
        <Busy k={button.toLowerCase()}>
          {icon}
          {button}
        </Busy>
      </Button>
      {invalid && <p className="w-full text-destructive text-sm">Enter an amount such as 5 or 5.25.</p>}
    </form>
  );
}

function DelegateForm({ self, disabled, onDelegate }: { self: Address; disabled: boolean; onDelegate(delegate: Address): Promise<boolean> | void }) {
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        const a = text.trim();
        // The contract reverts with BadDelegate for the backer's own address; zero is the revoke.
        const ok = isAddress(a, { strict: false }) && !isAddressEqual(a, zeroAddress) && !isAddressEqual(a, self);
        setInvalid(!ok);
        if (!ok) return;
        const sent = onDelegate(getAddress(a));
        if (sent instanceof Promise) void sent.then((done) => done && setText(""));
      }}
    >
      <label className="block">
        <span className={MICRO_LABEL}>Delegate address</span>
        <Input
          className={cn(FIELD, "w-full font-mono")}
          placeholder="0x…"
          autoComplete="off"
          spellCheck={false}
          value={text}
          aria-invalid={invalid || undefined}
          onChange={(e) => setText(e.target.value)}
          aria-label="Delegate address"
        />
      </label>
      <Button type="submit" disabled={disabled}>
        <Busy k="delegate my vote">Delegate my vote</Busy>
      </Button>
      {invalid && <p className="text-destructive text-sm">Enter another wallet's address: 0x and 40 hexadecimal characters.</p>}
    </form>
  );
}

const MAX_MILESTONE_BYTES = 500;

function MilestoneForm({ decimals, disabled, onPropose }: { decimals: number; disabled: boolean; onPropose(raw: bigint, text: string): Promise<boolean> | void }) {
  const [amount, setAmount] = useState("");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        const raw = parseUsdInput(amount, decimals);
        const bytes = new TextEncoder().encode(text.trim()).length;
        const problem =
          raw === null ? "Enter an amount such as 5 or 5.25." : bytes === 0 || bytes > MAX_MILESTONE_BYTES ? "Write the milestone in 1 to 500 bytes of text." : null;
        setError(problem);
        if (problem || raw === null) return;
        const sent = onPropose(raw, text.trim());
        if (sent instanceof Promise)
          void sent.then((ok) => {
            if (!ok) return;
            setAmount("");
            setText("");
          });
      }}
    >
      <label className="block">
        <span className={MICRO_LABEL}>Milestone amount in USD</span>
        <Input
          className={cn(FIELD, "w-40 font-money sm:w-44")}
          inputMode="decimal"
          placeholder="40"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          aria-label="Milestone amount in USD"
        />
      </label>
      <label className="block">
        <span className={MICRO_LABEL}>Milestone text</span>
        <Input
          className={cn(FIELD, "w-full")}
          placeholder="What the extra spending is for"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="Milestone text"
        />
      </label>
      <Button type="submit" disabled={disabled}>
        <Busy k="propose milestone">Propose milestone</Busy>
      </Button>
      {error && <p className="text-destructive text-sm">{error}</p>}
    </form>
  );
}

const STATUS_TONE: Record<string, Tone> = {
  paid: "ok",
  rejected: "bad",
  stuck: "bad",
  failed: "bad",
  voting: "info",
  approved: "info",
  paying: "warn",
};

function TxLink({ hash, explorer }: { hash: string; explorer: string | null }) {
  if (!explorer) return <>{shortAddr(hash)}</>;
  return (
    <a href={`${explorer}/tx/${hash}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline">
      {shortAddr(hash)}
      <ArrowUpRight aria-hidden className="size-3" />
    </a>
  );
}

function ago(iso: string, nowMs: number): string {
  const s = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86_400)} d ago`;
}

/** One element per payment (a purpose is rendered once): a row on desktop, a card on a phone. */
function Payments({ rows, explorer, live, nowMs }: { rows: Payment[]; explorer: string | null; live: boolean; nowMs: number }) {
  return (
    <ul className="-mx-1 divide-y divide-border">
      {rows.map((p) => (
        <li key={p.invoiceId} className="grid grid-cols-[1fr_auto] items-start gap-x-4 gap-y-1.5 px-1 py-3.5 sm:grid-cols-[88px_1fr_auto]">
          <span className="order-2 whitespace-nowrap text-right font-money font-semibold text-foreground sm:order-1 sm:text-left">{p.amountUsd} USD</span>
          <div className="order-1 min-w-0 sm:order-2">
            {/* Purpose: the payee's own text, shown as plain text. */}
            <a href={`/payments/${p.invoiceId}`} className="line-clamp-2 break-words text-[13.5px] text-foreground underline-offset-4 hover:underline" title={p.purpose}>
              {p.purpose}
            </a>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[11.5px] text-muted-foreground">
              <span>
                to <span className="font-mono">{shortAddr(p.payee)}</span>
              </span>
              <span aria-hidden>·</span>
              <span>{ago(p.createdAt, nowMs)}</span>
              {p.paymentTxHash && (
                <>
                  <span aria-hidden>·</span>
                  <span className="font-mono">
                    <TxLink hash={p.paymentTxHash} explorer={explorer} />
                  </span>
                </>
              )}
            </p>
          </div>
          <div className="order-3 col-span-2 flex flex-wrap items-center gap-1.5 sm:col-span-1 sm:justify-end">
            {p.status === "paying" ? (
              <span role="status" aria-label="paying" className="inline-flex items-center gap-1.5">
                <Spinner className="size-3.5 text-status-warn-text" />
                <StatusPill tone="warn">paying</StatusPill>
              </span>
            ) : (
              <StatusPill tone={STATUS_TONE[p.status] ?? "muted"}>{p.status}</StatusPill>
            )}
            {/* Shown only for HSP's own attribution result, never inferred (CLAUDE.md). */}
            {live && p.status === "paid" && p.attributionVerified === true && <StatusPill tone="ok">Paid through HSP</StatusPill>}
          </div>
        </li>
      ))}
    </ul>
  );
}
