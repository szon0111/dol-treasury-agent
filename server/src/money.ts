import { formatUnits, keccak256, stringToBytes, toHex, type Hex } from "viem";

const USD = /^(\d{1,12})(?:\.(\d+))?$/;

/** Exact decimal-string parsing; never a float (gap B10). */
export function parseUsd(text: string, decimals: number): bigint {
  const m = USD.exec(text);
  if (!m) throw new Error('amount must be a decimal string such as "5" or "5.25"');
  const whole = m[1]!;
  const frac = m[2] ?? "";
  if (frac.length > decimals) throw new Error(`amount has more than ${decimals} decimal places`);
  const scale = 10n ** BigInt(decimals);
  return BigInt(whole) * scale + (frac === "" ? 0n : BigInt(frac.padEnd(decimals, "0")));
}

export const formatUsd = (raw: bigint, decimals: number): string => formatUnits(raw, decimals);

/** 32 random bytes as 0x plus 64 hex characters (gap B10). */
export const newInvoiceId = (): Hex => toHex(crypto.getRandomValues(new Uint8Array(32)));

export const purposeHash = (text: string): Hex => keccak256(stringToBytes(text));
