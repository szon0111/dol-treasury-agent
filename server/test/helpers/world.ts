import { eq } from "drizzle-orm";
import type { Address, Hex } from "viem";
import type { Treasury } from "../../src/chain/treasury";
import { closeDb, openDb, type Db } from "../../src/db/client";
import { invoices } from "../../src/db/schema";
import { StandInHsp, type StandInOptions } from "../../src/hsp/standin";
import type { ChainConfig, HspClient } from "../../src/hsp/types";
import { syncOne } from "../../src/jobs/sync";
import { newInvoiceId, parseUsd, purposeHash } from "../../src/money";
import { Payer, type PayerOptions } from "../../src/payer/payer";
import { startAnvil, treasuryFor, type Fixture } from "./anvil";

export interface World {
  fx: Fixture;
  db: Db;
  chain: Treasury;
  hsp: StandInHsp;
  chainConfig: ChainConfig;
  clock: { t: number; now: () => Date; advance(ms: number): void };
  payer(owner?: string, extra?: Partial<PayerOptions> & { hsp?: HspClient }): Payer;
  invoice(usd: string, payee?: Address): Promise<Hex>;
  row(id: Hex): Promise<typeof invoices.$inferSelect>;
  stop(): void;
}

export async function makeWorld(o: { checkPayee?: boolean; standin?: Partial<StandInOptions>; redirectPaymentsTo?: Address } = {}): Promise<World> {
  const fx = await startAnvil({ checkPayee: o.checkPayee ?? true });
  const db = await openDb("pglite:memory");
  const chain = treasuryFor(fx);
  const clock = {
    t: Date.now(),
    now: () => new Date(clock.t),
    advance(ms: number) {
      clock.t += ms;
    },
  };
  const hsp = new StandInHsp({
    chainId: fx.chainId,
    token: fx.token,
    decimals: 6,
    now: clock.now,
    pay: (to, amount) => chain.transferFromAgent(o.redirectPaymentsTo ?? to, amount),
    ...o.standin,
  });
  const chainConfig = await hsp.getChainConfig();
  hsp.calls.length = 0;
  return {
    fx, db, chain, hsp, chainConfig, clock,
    payer: (owner = "p1", extra = {}) =>
      new Payer({ db, chain, hsp, chainConfig, merchantName: "onchaintom", owner, now: clock.now, pollMs: 0, ...extra }),
    async invoice(usd, payee = fx.addr.vendor) {
      const id = newInvoiceId();
      const purpose = `test invoice ${usd}`;
      const raw = parseUsd(usd, 6);
      await db.insert(invoices).values({
        id, vendorKeyId: "test", payee, amountUsd: usd, amountRaw: raw.toString(), purpose, purposeHash: purposeHash(purpose), contractState: "pending",
      });
      await chain.requestPayment(id, payee, raw, purposeHash(purpose));
      await syncOne(db, chain, id);
      return id;
    },
    async row(id) {
      const [r] = await db.select().from(invoices).where(eq(invoices.id, id));
      return r!;
    },
    stop: (() => {
      let stopped = false; // afterEach may call stop twice on the same world
      return () => {
        if (stopped) return;
        stopped = true;
        void closeDb(db);
        fx.stop();
      };
    })(),
  };
}
