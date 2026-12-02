import { describe, expect, test } from "vitest";
import { countdown, parseUsdInput, pct, shortAddr, usd } from "./format";

describe("format", () => {
  test("usd shows the server's decimal string", () => {
    expect(usd({ raw: "5250000", usd: "5.25" })).toBe("5.25 USD");
    expect(usd(undefined)).toBe("–");
  });

  test("shortAddr keeps the start and the end", () => {
    expect(shortAddr("0x04bbA5D893383F899F29b946Db2A34c7Ea8D2e7f")).toBe("0x04bb…2e7f");
  });

  test("countdown shows minutes and seconds, never below zero", () => {
    expect(countdown(125_000, 0)).toBe("2:05");
    expect(countdown(59_001, 0)).toBe("1:00");
    expect(countdown(0, 5_000)).toBe("0:00");
  });

  test("pct is a share of the total, 0 for an empty total", () => {
    expect(pct({ raw: "50", usd: "" }, { raw: "100", usd: "" })).toBe(50);
    expect(pct({ raw: "1", usd: "" }, { raw: "3", usd: "" })).toBe(33.33);
    expect(pct({ raw: "1", usd: "" }, { raw: "0", usd: "" })).toBe(0);
  });
});

describe("parseUsdInput", () => {
  test("converts decimal strings to raw units", () => {
    expect(parseUsdInput("5", 6)).toBe(5_000_000n);
    expect(parseUsdInput("5.25", 6)).toBe(5_250_000n);
    expect(parseUsdInput("0.000001", 6)).toBe(1n);
  });

  test.each(["", "0", "0.0", "-1", "1e3", " 5", "5.", ".5", "1,000", "5.1234567"])("parseUsdInput refuses %p", (bad) => {
    expect(parseUsdInput(bad, 6)).toBeNull();
  });
});
