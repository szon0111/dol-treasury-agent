import { useQuery } from "@tanstack/react-query";
import { getStatus, type Status } from "../lib/api";
import { useNow } from "../hooks/useNow";

export function statusText(s: Status, nowMs: number): string {
  const ran = s.loop.lastRunAt ? Math.max(0, Math.round((nowMs - Date.parse(s.loop.lastRunAt)) / 1000)) : null;
  const failing = s.loop.failing;
  return [
    `v${s.version}`,
    `chain head ${s.chainHead.ageSeconds} s old`,
    ran === null ? "payer not run yet" : `payer ran ${ran} s ago`,
    `${s.invoices.open} open, ${s.invoices.stuck} stuck`,
    ...(failing.length ? [`failing: ${failing.join(", ")}`] : []),
  ].join(" · ");
}

/** One line in the footer: the service is running, and how fresh it is. */
export function StatusLine() {
  const nowMs = useNow();
  const s = useQuery({ queryKey: ["status"], queryFn: getStatus, refetchInterval: 10_000 });
  if (!s.data) return null;
  const bad = s.data.invoices.stuck > 0 || s.data.loop.failing.length > 0;
  return <span className={bad ? "font-mono text-destructive" : "font-mono"}>{statusText(s.data, nowMs)}</span>;
}
