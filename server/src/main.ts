import type { Hono } from "hono";
import { GovernanceIndex } from "./chain/governance";
import { Treasury } from "./chain/treasury";
import { loadConfig, type Config } from "./config";
import { closeDb, openDb, type Db } from "./db/client";
import { safeError } from "./errors";
import { adoptLocks } from "./db/locks";
import { createApp } from "./http/app";
import { LiveHsp } from "./hsp/live";
import { StandInHsp } from "./hsp/standin";
import type { HspClient } from "./hsp/types";
import { closeExpired } from "./jobs/closer";
import { startLoop } from "./jobs/loop";
import { syncStates } from "./jobs/sync";
import { Payer } from "./payer/payer";

/** Seconds Bun.serve waits on a request (Bun default: 10). */
export const SERVE_IDLE_TIMEOUT_S = 120;

/** Runs each job in turn; one failure is logged and never stops the others. */
/** What GET /status reports about the background jobs. */
export interface OpsState {
  lastRunAt: string | null;
  failing: Record<string, string>;
}

export async function runJobs(jobs: [string, () => Promise<unknown>][], log: (s: string) => void, ops?: OpsState): Promise<void> {
  for (const [name, job] of jobs) {
    try {
      await job();
      if (ops) delete ops.failing[name];
    } catch (e) {
      log(`${name} failed: ${safeError(e)}`);
      if (ops) ops.failing[name] = "failing"; // the message goes to the log only
    }
  }
  if (ops) ops.lastRunAt = new Date().toISOString();
}

export interface BootOptions {
  loopMs?: number;
  pollMs?: number;
  hsp?: HspClient;
  fetchIp?: () => Promise<string>;
  log?: (s: string) => void;
}

export async function boot(env: Record<string, string | undefined>, o: BootOptions = {}) {
  const log = o.log ?? console.log;
  const cfg: Config = loadConfig(env);
  const chain = new Treasury({
    rpcUrl: cfg.RPC_URL, chainId: cfg.CHAIN_ID, address: cfg.TREASURY_ADDRESS,
    agentKey: cfg.AGENT_KEY, relayerKey: cfg.RELAYER_KEY,
  });
  const actual = await chain.pub.getChainId();
  if (actual !== cfg.CHAIN_ID) throw new Error(`RPC_URL serves chain ${actual}, but CHAIN_ID is ${cfg.CHAIN_ID}`);
  const contractAgent = await chain.contractAgent();
  if (contractAgent.toLowerCase() !== chain.agent.address.toLowerCase()) {
    throw new Error(`the treasury's agent is ${contractAgent}, but AGENT_KEY is ${chain.agent.address}`);
  }
  if ((await chain.agentAllowance()) === 0n) {
    throw new Error("the agent wallet has no allowance to the treasury, so returnFunds would fail: run bun run setup-agent");
  }
  const db: Db = await openDb(cfg.DATABASE_URL);
  const token = await chain.token();
  const decimals = await chain.tokenDecimals();

  const hsp: HspClient =
    o.hsp ??
    (cfg.HSP_MODE === "live"
      ? await LiveHsp.http(cfg.HSP_URL, undefined, { chainId: cfg.HSP_CHAIN_ID ?? cfg.CHAIN_ID, symbol: cfg.HSP_TOKEN_SYMBOL })
      : new StandInHsp({ chainId: cfg.CHAIN_ID, token, decimals, pay: (to, amount) => chain.transferFromAgent(to, amount) }));
  const chainConfig = await hsp.getChainConfig();
  if (chainConfig.decimals !== decimals) {
    throw new Error(`HSP token has ${chainConfig.decimals} decimals, the treasury token has ${decimals} (gap D2)`);
  }
  if (!cfg.allowSplitNetworks && (chainConfig.chainId !== cfg.CHAIN_ID || chainConfig.token.toLowerCase() !== token.toLowerCase())) {
    throw new Error(
      `HSP pays on chain ${chainConfig.chainId} with token ${chainConfig.token}, but the treasury is on chain ${cfg.CHAIN_ID} with token ${token}. Set ALLOW_SPLIT_NETWORKS=true only for the v0.1 fallback (gap D2).`,
    );
  }

  const owner = `boot-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  const adopted = await adoptLocks(db, owner);
  const payer = new Payer({
    db, chain, hsp, chainConfig, merchantName: cfg.MERCHANT_NAME, owner, pollMs: o.pollMs, splitNetworks: cfg.allowSplitNetworks,
  });
  const ops: OpsState = { lastRunAt: null, failing: {} };
  const app: Hono = createApp({ cfg, db, chain, decimals, fetchIp: o.fetchIp, webDist: env.WEB_DIST, readCacheMs: 2_000, ops });
  // Each job has its own try, so a failing closer (a relayer with no gas) never stops the payer.
  const governance = new GovernanceIndex(chain);
  const jobs: [string, () => Promise<unknown>][] = [
    ["sync", () => syncStates(db, chain)],
    ["closer", () => closeExpired(db, chain, governance)],
    ["payer", () => payer.tick()],
  ];
  const stopLoop = startLoop(() => runJobs(jobs, log, ops), o.loopMs ?? 5_000);
  log(`dol-server: ${cfg.HSP_MODE} HSP, chain ${cfg.CHAIN_ID}, treasury ${chain.address}, agent ${chain.agent.address}, relayer ${chain.relayer.address}, adopted ${adopted} locks`);
  const stop = async () => {
    await stopLoop(); // a running job finishes before the database closes
    await closeDb(db);
  };
  return { app, payer, cfg, db, chain, stop };
}

if (import.meta.main) {
  const b = await boot(process.env);
  Bun.serve({ port: b.cfg.PORT, fetch: b.app.fetch, idleTimeout: SERVE_IDLE_TIMEOUT_S });
  console.log(`listening on ${b.cfg.PORT}`);
}
