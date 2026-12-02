import { describe, expect, test } from "bun:test";
import { formatUsd, newInvoiceId, parseUsd, purposeHash } from "../src/money";

describe("parseUsd", () => {
  test("converts decimal strings to raw units", () => {
    expect(parseUsd("5", 6)).toBe(5_000_000n);
    expect(parseUsd("5.25", 6)).toBe(5_250_000n);
    expect(parseUsd("0.000001", 6)).toBe(1n);
    expect(parseUsd("007", 6)).toBe(7_000_000n);
    expect(parseUsd("100", 18)).toBe(100n * 10n ** 18n);
  });

  test("parseUsd refuses more decimals than the token has", () => {
    expect(() => parseUsd("5.1234567", 6)).toThrow(/decimal places/);
  });

  test.each(["-1", "1e3", " 5", "5.", "", ".5", "1,000", "1234567890123", "5 USD"])(
    "parseUsd refuses %p",
    (bad) => {
      expect(() => parseUsd(bad, 6)).toThrow(/decimal string/);
    },
  );
});

describe("ids and hashes", () => {
  test("formatUsd shows the decimal amount", () => {
    expect(formatUsd(5_250_000n, 6)).toBe("5.25");
  });

  test("newInvoiceId is 32 random bytes", () => {
    const a = newInvoiceId();
    expect(a).toMatch(/^0x[0-9a-f]{64}$/);
    expect(newInvoiceId()).not.toBe(a);
  });

  test("purposeHash is keccak256 of the UTF-8 text", () => {
    expect(purposeHash("")).toBe("0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470");
    expect(purposeHash("café")).not.toBe(purposeHash("cafe"));
  });
});
