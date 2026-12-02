import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useConnection } from "wagmi";
import { CHAIN_ID, POLL_MS } from "../config";
import { useNow } from "../hooks/useNow";
import { type Call, useSendTx } from "../hooks/useSendTx";
import { getBacker, getTreasury } from "../lib/api";
import { tokenAbi, treasuryAbi } from "../lib/abi";
import { positionCalls, randomId } from "../lib/positionCalls";
import { LoadingState, Notice } from "@/components/portal";
import { TreasuryView, type TreasuryActions } from "./TreasuryView";

export function TreasuryPage() {
  const c = useConnection();
  const nowMs = useNow();
  const tx = useSendTx();
  const queryClient = useQueryClient();
  const treasury = useQuery({ queryKey: ["treasury"], queryFn: getTreasury, refetchInterval: POLL_MS });
  const me = useQuery({
    queryKey: ["backer", c.address],
    queryFn: () => getBacker(c.address!),
    enabled: !!c.address,
    refetchInterval: POLL_MS,
  });

  if (treasury.isError) return <Notice tone="bad">The server did not answer: {String(treasury.error)}</Notice>;
  if (!treasury.data) return <LoadingState>Loading the treasury…</LoadingState>;
  const t = treasury.data;

  const chainWarning =
    t.chainId !== CHAIN_ID
      ? `This page is built for chain ${CHAIN_ID}, but the server reports chain ${t.chainId}.`
      : c.address && c.chainId !== CHAIN_ID
        ? `Switch your wallet to chain ${CHAIN_ID}.`
        : null;
  const ready = !!c.address && !chainWarning && !!me.data;
  const after = () => {
    void treasury.refetch();
    void me.refetch();
  };

  const pos = positionCalls(t);
  /** Runs the calls, refreshes the figures and reports whether they all went through. */
  const send = (label: string, calls: Call[]) =>
    tx.run(label, calls).then((ok) => {
      after();
      return ok;
    });

  const actions: TreasuryActions | null = ready
    ? {
        setDelegate: (delegate) => send("delegate my vote", pos.setDelegate(delegate)),
        revokeDelegate: () => void send("revoke delegate", pos.revokeDelegate()),
        claimReturns: () => void send("claim returns", pos.claimReturns()),
        proposeWindDown: () => void send("propose wind-down", pos.proposeWindDown()).then((ok) => ok && void queryClient.invalidateQueries({ queryKey: ["proposals"] })),
        exit: () => void send("withdraw my share", pos.exit()),
        payReturns: (raw) => send("pay returns", pos.payReturns(raw, BigInt(me.data!.allowance))),
        proposeMilestone: (raw, text) =>
          send("propose milestone", pos.proposeMilestone(randomId(), raw, text)).then((ok) => {
            if (ok) void queryClient.invalidateQueries({ queryKey: ["proposals"] });
            return ok;
          }),
        mint: () =>
          void tx
            .run("get test USD", [{ address: t.token, abi: tokenAbi, functionName: "mint", args: [c.address, 100n * 10n ** BigInt(t.decimals)] }])
            .then(after),
        deposit: (raw) => {
          const needsApprove = BigInt(me.data!.allowance) < raw;
          return tx
            .run("deposit", [
              ...(needsApprove ? [{ address: t.token, abi: tokenAbi, functionName: "approve", args: [t.treasury, raw] }] : []),
              { address: t.treasury, abi: treasuryAbi, functionName: "deposit", args: [raw] },
            ])
            .then((ok) => {
              after();
              return ok;
            });
        },
        withdraw: () => void tx.run("withdraw", [{ address: t.treasury, abi: treasuryAbi, functionName: "withdraw" }]).then(after),
        closeFunding: () => void tx.run("close funding", [{ address: t.treasury, abi: treasuryAbi, functionName: "closeFunding" }]).then(after),
        start: () => void tx.run("start", [{ address: t.treasury, abi: treasuryAbi, functionName: "start" }]).then(after),
      }
    : null;

  return <TreasuryView t={t} me={me.data ?? null} nowMs={nowMs} busy={tx.busy} phase={tx.phase} error={tx.error} actions={actions} chainWarning={chainWarning} />;
}
