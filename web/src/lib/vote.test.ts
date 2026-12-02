import { keccak256, stringToBytes } from "viem";
import { describe, expect, test } from "vitest";
import type { Proposal } from "./api";
import { voteBlocker } from "./vote";

const H = keccak256(stringToBytes("p"));
const PAYEE = "0x00000000000000000000000000000000000000aa";
const p = { deadline: "2026-12-01T00:03:00.000Z", voted: false, purpose: "p", purposeHash: H, payee: PAYEE, amount: { raw: "1", usd: "0.000001" }, typedData: { message: { purposeHash: H, payee: PAYEE, amount: "1" } } } as unknown as Proposal;
const before = Date.parse("2026-12-01T00:01:00Z");
const ok = { connected: true, rightChain: true, chainId: 133, contribution: 30n, nowMs: before };

describe("voteBlocker", () => {
  test("a backer on the right chain before the deadline can vote", () => {
    expect(voteBlocker(p, ok)).toBeNull();
  });

  test("names the first reason that blocks the vote", () => {
    expect(voteBlocker(p, { ...ok, connected: false })).toBe("Connect a wallet to vote.");
    expect(voteBlocker(p, { ...ok, rightChain: false })).toBe("Switch your wallet to chain 133 to vote.");
    expect(voteBlocker(p, { ...ok, nowMs: Date.parse("2026-12-01T00:03:01Z") })).toBe("Voting is closed.");
    expect(voteBlocker({ ...p, voted: true }, ok)).toBe("You voted on this payment.");
    expect(voteBlocker(p, { ...ok, contribution: 0n })).toBe("Only backers can vote.");
  });

  test("an unknown deposit is not reported as no deposit", () => {
    expect(voteBlocker(p, { ...ok, contribution: null })).toBe("Checking your deposit…");
    expect(voteBlocker(p, { ...ok, contribution: null, depositError: true })).toBe("Could not read your deposit. Retrying…");
  });
  test("the vote is blocked unless the purpose matches the hash that the vote signs", () => {
    const signed = keccak256(stringToBytes("200 flyers"));
    const other = keccak256(stringToBytes("something else"));
    const td = (h: string) => ({ message: { purposeHash: h, payee: PAYEE, amount: "1" } }) as unknown as Proposal["typedData"];
    const msg = "The purpose text does not match the on-chain record. Do not vote; report it.";
    expect(voteBlocker({ ...p, purpose: "200 flyers", purposeHash: signed, typedData: td(signed) }, ok)).toBeNull();
    expect(voteBlocker({ ...p, purpose: "something else", purposeHash: signed, typedData: td(signed) }, ok)).toBe(msg);
    // The top-level hash agrees with the text, but the signed one does not.
    expect(voteBlocker({ ...p, purpose: "something else", purposeHash: other, typedData: td(signed) }, ok)).toBe(msg);
    // A missing signed hash blocks the vote instead of skipping the check.
    expect(voteBlocker({ ...p, purpose: "200 flyers", purposeHash: signed, typedData: undefined as never }, ok)).toBe(msg);
  });

  describe("v0.3 governance records", () => {
    const WD = keccak256(stringToBytes("WIND_DOWN"));
    const ZERO = "0x0000000000000000000000000000000000000000";
    const msg = "The purpose text does not match the on-chain record. Do not vote; report it.";
    const text = "Wind down the treasury: stop all payments and return the money to the backers.";
    const wd = (hash: string, signedHash = hash, payee = ZERO, amount = "0") =>
      ({ ...p, kind: "windDown", payee, amount: { raw: amount, usd: "0" }, purpose: text, purposeHash: hash, typedData: { message: { purposeHash: signedHash, payee, amount } } }) as unknown as Proposal;

    test("a wind-down compares purposeHash with keccak256('WIND_DOWN') instead of hashing the text", () => {
      expect(keccak256(stringToBytes(text))).not.toBe(WD);
      expect(voteBlocker(wd(WD), ok)).toBeNull();
    });

    test("a wind-down with any other hash is blocked", () => {
      const textHash = keccak256(stringToBytes(text));
      expect(voteBlocker(wd(textHash), ok)).toBe(msg);
      expect(voteBlocker(wd(WD, textHash), ok)).toBe(msg);
    });

    test("a wind-down must sign a zero payee and a zero amount", () => {
      expect(voteBlocker(wd(WD, WD, "0x000000000000000000000000000000000000beef"), ok)).toBe(msg);
      expect(voteBlocker(wd(WD, WD, ZERO, "50000000"), ok)).toBe(msg);
    });

    test("a payment whose hash is keccak256('WIND_DOWN') still needs its text to match", () => {
      expect(voteBlocker({ ...wd(WD), kind: "payment" }, ok)).toBe(msg);
    });

    test("a milestone hashes its text like a payment and must sign a zero payee", () => {
      const h = keccak256(stringToBytes("Ship the app"));
      const ms = (payee: string) =>
        ({ ...p, kind: "milestone", payee, amount: { raw: "40000000", usd: "40" }, purpose: "Ship the app", purposeHash: h, typedData: { message: { purposeHash: h, payee, amount: "40000000" } } }) as unknown as Proposal;
      expect(voteBlocker(ms(ZERO), ok)).toBeNull();
      expect(voteBlocker(ms("0x000000000000000000000000000000000000beef"), ok)).toBe(msg);
      expect(voteBlocker({ ...ms(ZERO), purpose: "Something else" }, ok)).toBe(msg);
    });
  });
  test("the shown amount and payee must equal the signed ones", () => {
    const sig = { message: { purposeHash: H, payee: "0x00000000000000000000000000000000000000aa", amount: "5000000" } } as unknown as Proposal["typedData"];
    const base = { ...p, payee: "0x00000000000000000000000000000000000000AA", amount: { raw: "5000000", usd: "5" }, typedData: sig } as Proposal;
    expect(voteBlocker(base, ok)).toBeNull();
    expect(voteBlocker({ ...base, amount: { raw: "500000", usd: "0.5" } }, ok)).toBe("The purpose text does not match the on-chain record. Do not vote; report it.");
    expect(voteBlocker({ ...base, payee: "0x00000000000000000000000000000000000000bb" }, ok)).toBe("The purpose text does not match the on-chain record. Do not vote; report it.");
  });
  test("a record labelled payment that signs a zero payee is blocked", () => {
    const Z = "0x0000000000000000000000000000000000000000";
    const sig = { message: { purposeHash: H, payee: Z, amount: "1" } } as unknown as Proposal["typedData"];
    expect(voteBlocker({ ...p, kind: "payment", payee: Z, typedData: sig } as Proposal, ok)).toBe("The purpose text does not match the on-chain record. Do not vote; report it.");
  });
});
