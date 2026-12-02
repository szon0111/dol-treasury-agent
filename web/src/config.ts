/** The chain this build talks to. Plan 4 rebuilds with the payment network's values. */
export const CHAIN_ID = Number(import.meta.env.VITE_CHAIN_ID ?? 133);
export const RPC_URL: string = import.meta.env.VITE_RPC_URL ?? "https://testnet.hsk.xyz";
export const POLL_MS = 3_000;
