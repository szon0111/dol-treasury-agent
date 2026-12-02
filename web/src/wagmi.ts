import { defineChain } from "viem";
import { createConfig, http, injected } from "wagmi";
import { chainLabel } from "./chains";
import { CHAIN_ID, RPC_URL } from "./config";

const label = chainLabel(CHAIN_ID);

export const chain = defineChain({
  id: CHAIN_ID,
  name: label.name,
  nativeCurrency: { name: label.gas, symbol: label.gas, decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
});

export const wagmiConfig = createConfig({
  chains: [chain],
  connectors: [injected()],
  transports: { [chain.id]: http(RPC_URL) },
});
