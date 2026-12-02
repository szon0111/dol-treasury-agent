import { describe, expect, test } from "vitest";
import { chainLabel } from "./chains";

describe("chainLabel", () => {
  test("names HSK testnet with HSK gas", () => {
    expect(chainLabel(133)).toEqual({ name: "HSK testnet", gas: "HSK", explorer: null });
  });
  test("names Ethereum Sepolia with ETH gas", () => {
    expect(chainLabel(11155111)).toEqual({ name: "Ethereum Sepolia", gas: "ETH", explorer: "https://sepolia.etherscan.io" });
  });
  test("falls back to the chain ID", () => {
    expect(chainLabel(31337)).toEqual({ name: "Chain 31337", gas: "ETH", explorer: null });
  });
});
