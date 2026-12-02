/** Names, gas tokens and block explorers of the networks Dol is deployed on. */
export interface ChainLabel {
  name: string;
  gas: string;
  /** Base URL for /tx/<hash> links; null where no explorer address was verified. */
  explorer: string | null;
}

const KNOWN: Record<number, ChainLabel> = {
  133: { name: "HSK testnet", gas: "HSK", explorer: null },
  177: { name: "HSK mainnet", gas: "HSK", explorer: null },
  11155111: { name: "Ethereum Sepolia", gas: "ETH", explorer: "https://sepolia.etherscan.io" },
};

export function chainLabel(id: number): ChainLabel {
  return KNOWN[id] ?? { name: `Chain ${id}`, gas: "ETH", explorer: null };
}
