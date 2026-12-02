// server/scripts/backer-agent/delegate.ts
// The one transaction a backer key sends for its agent: setDelegate(agent).
import { createPublicClient, createWalletClient, defineChain, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { treasuryAbi } from "../../src/chain/abi";

export async function setDelegate(o: { rpcUrl: string; chainId: number; treasury: Address; backerKey: Hex; delegate: Address }): Promise<Hex> {
  const chain = defineChain({
    id: o.chainId,
    name: `chain-${o.chainId}`,
    nativeCurrency: { name: "HSK", symbol: "HSK", decimals: 18 },
    rpcUrls: { default: { http: [o.rpcUrl] } },
  });
  const account = privateKeyToAccount(o.backerKey);
  const pub = createPublicClient({ chain, transport: http(o.rpcUrl), pollingInterval: 1_000 });
  const wallet = createWalletClient({ chain, transport: http(o.rpcUrl), account });
  const { request } = await pub.simulateContract({ address: o.treasury, abi: treasuryAbi, functionName: "setDelegate", args: [o.delegate], account });
  const hash = await wallet.writeContract(request);
  const receipt = await pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`setDelegate reverted in ${hash}`);
  return hash;
}
