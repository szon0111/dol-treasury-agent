import { Treasury } from "../src/chain/treasury";
import { loadConfig } from "../src/config";

const cfg = loadConfig(process.env);
const chain = new Treasury({
  rpcUrl: cfg.RPC_URL, chainId: cfg.CHAIN_ID, address: cfg.TREASURY_ADDRESS,
  agentKey: cfg.AGENT_KEY, relayerKey: cfg.RELAYER_KEY,
});
const hash = await chain.approveTreasuryFromAgent();
console.log(`agent ${chain.agent.address} approved treasury ${chain.address}: ${hash}`);
