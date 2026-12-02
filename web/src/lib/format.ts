export interface Money {
  raw: string;
  usd: string;
}

export const usd = (m: Money | undefined): string => (m ? `${m.usd} USD` : "–");

export const shortAddr = (a: string): string => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** "m:ss" until targetMs; "0:00" once it has passed. */
export function countdown(targetMs: number, nowMs: number): string {
  const s = Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** part as a percentage of total, two decimals. */
export function pct(part: Money, total: Money): number {
  const t = BigInt(total.raw);
  return t === 0n ? 0 : Number((BigInt(part.raw) * 10_000n) / t) / 100;
}

const USD = /^(\d{1,12})(?:\.(\d+))?$/;

/** Exact decimal-string parsing, like the server's parseUsd. null for anything else, or for zero. */
export function parseUsdInput(text: string, decimals: number): bigint | null {
  const m = USD.exec(text);
  if (!m) return null;
  const frac = m[2] ?? "";
  if (frac.length > decimals) return null;
  const raw = BigInt(m[1]!) * 10n ** BigInt(decimals) + (frac === "" ? 0n : BigInt(frac.padEnd(decimals, "0")));
  return raw === 0n ? null : raw;
}
