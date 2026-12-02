import { createHash, timingSafeEqual } from "node:crypto";

/** Gap C1: `Authorization: Bearer <key>`; keys come from VENDOR_API_KEYS. */
export function authKey(header: string | undefined, keys: string[]): string | null {
  const m = header?.match(/^Bearer (.+)$/);
  if (!m) return null;
  const got = Buffer.from(m[1]!);
  for (const k of keys) {
    const want = Buffer.from(k);
    if (want.length === got.length && timingSafeEqual(want, got)) return k;
  }
  return null;
}

/** A short, non-reversible label for a key, stored on each invoice. */
export const keyId = (key: string): string => createHash("sha256").update(key).digest("hex").slice(0, 12);

/** Sliding one-hour window per key. In memory: there is one machine (gap C3). */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly perHour: number) {}

  /** Checks without counting; pair with record() to count only what succeeded. */
  wouldAllow(id: string, nowMs = Date.now()): boolean {
    return (this.hits.get(id) ?? []).filter((t) => nowMs - t < 3_600_000).length < this.perHour;
  }

  record(id: string, nowMs = Date.now()): void {
    const recent = (this.hits.get(id) ?? []).filter((t) => nowMs - t < 3_600_000);
    recent.push(nowMs);
    this.hits.set(id, recent);
  }

  allow(id: string, nowMs = Date.now()): boolean {
    const recent = (this.hits.get(id) ?? []).filter((t) => nowMs - t < 3_600_000);
    if (recent.length >= this.perHour) {
      this.hits.set(id, recent);
      return false;
    }
    recent.push(nowMs);
    this.hits.set(id, recent);
    return true;
  }
}
