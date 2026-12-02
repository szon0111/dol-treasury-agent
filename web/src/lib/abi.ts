import { erc20Abi } from "viem";

/** The DolTreasury functions a backer or the founder calls from the page. */
export const treasuryAbi = [
  { type: "function", name: "deposit", stateMutability: "nonpayable", inputs: [{ name: "amount", type: "uint256" }], outputs: [] },
  { type: "function", name: "withdraw", stateMutability: "nonpayable", inputs: [], outputs: [] },
  { type: "function", name: "closeFunding", stateMutability: "nonpayable", inputs: [], outputs: [] },
  { type: "function", name: "start", stateMutability: "nonpayable", inputs: [], outputs: [] },
  // v0.3
  { type: "function", name: "setDelegate", stateMutability: "nonpayable", inputs: [{ name: "delegate", type: "address" }], outputs: [] },
  { type: "function", name: "proposeWindDown", stateMutability: "nonpayable", inputs: [], outputs: [{ name: "id", type: "bytes32" }] },
  { type: "function", name: "exit", stateMutability: "nonpayable", inputs: [], outputs: [] },
  { type: "function", name: "payReturns", stateMutability: "nonpayable", inputs: [{ name: "amount", type: "uint256" }], outputs: [] },
  { type: "function", name: "claimReturns", stateMutability: "nonpayable", inputs: [], outputs: [] },
  {
    type: "function",
    name: "proposeMilestone",
    stateMutability: "nonpayable",
    inputs: [
      { name: "id", type: "bytes32" },
      { name: "amount", type: "uint256" },
      { name: "text", type: "string" },
    ],
    outputs: [],
  },
] as const;

/** ERC-20 plus MockUSD's open mint (HSK testnet only). */
export const tokenAbi = [
  ...erc20Abi,
  {
    type: "function",
    name: "mint",
    stateMutability: "nonpayable",
    inputs: [
      { name: "to", type: "address" },
      { name: "amount", type: "uint256" },
    ],
    outputs: [],
  },
] as const;
