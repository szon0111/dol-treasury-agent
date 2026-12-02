import { useQuery } from "@tanstack/react-query";
import { chainLabel } from "../chains";
import { CHAIN_ID, POLL_MS } from "../config";
import { getTreasury } from "../lib/api";
import { cn } from "@/lib/utils";

/** Dol means "stone" in Korean: three stacked stones, each smaller, held in balance. */
export function DolMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn("size-8", className)}>
      <rect width="32" height="32" rx="9" className="fill-primary" />
      <rect x="5" y="20.5" width="22" height="5.5" rx="2.75" className="fill-primary-foreground" />
      <rect x="8" y="13.5" width="15" height="5" rx="2.5" className="fill-primary-foreground/75" />
      <rect x="11.5" y="7" width="8.5" height="4.6" rx="2.3" className="fill-brand-accent" />
    </svg>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <DolMark className={compact ? "size-7" : undefined} />
      <div className="leading-tight">
        <span className="block font-heading text-[17px] text-foreground">Dol</span>
        {!compact && <span className="block text-[11px] text-muted-foreground">Backer-governed treasury</span>}
      </div>
    </div>
  );
}

/** The network and HSP mode, read from the server: what the page shows is what the server runs. */
export function NetworkChip({ className }: { className?: string }) {
  const t = useQuery({ queryKey: ["treasury"], queryFn: getTreasury, refetchInterval: POLL_MS });
  const name = chainLabel(t.data?.chainId ?? CHAIN_ID).name;
  const live = t.data?.hspMode === "live";
  return (
    <span className={cn("text-[12px] text-muted-foreground", className)}>
      <span className="font-medium text-foreground">{name}</span>
      {" · "}
      <span className={live ? "font-medium text-status-ok-text" : ""}>{t.data ? (live ? "HSP live" : "HSP stand-in") : "…"}</span>
    </span>
  );
}
