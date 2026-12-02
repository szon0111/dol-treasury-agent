import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Treasury } from "../src/chain/treasury";
import { closeDb, openDb, type Db } from "../src/db/client";
import { createApp } from "../src/http/app";
import { startAnvil, treasuryFor, type Fixture } from "./helpers/anvil";
import { testConfig } from "./helpers/config";

let fx: Fixture;
let chain: Treasury;
let db: Db;

beforeAll(async () => {
  fx = await startAnvil();
  chain = treasuryFor(fx);
  db = await openDb("pglite:memory");
});
afterAll(async () => {
  await closeDb(db);
  fx.stop();
});

test("page reads hit the chain once per cache window", async () => {
  let phaseReads = 0;
  let weightReads = 0;
  const phase = chain.phase.bind(chain);
  const weightOf = chain.weightOf.bind(chain);
  chain.phase = async () => (phaseReads++, phase());
  chain.weightOf = async (a) => (weightReads++, weightOf(a));
  const app = createApp({ cfg: testConfig(fx), db, chain, decimals: 6, readCacheMs: 60_000 });
  for (let i = 0; i < 3; i++) {
    expect((await app.request("/treasury")).status).toBe(200);
    expect((await app.request(`/backers/${fx.addr.b30}`)).status).toBe(200);
  }
  expect(phaseReads).toBe(1);
  expect(weightReads).toBe(1);
});

test("fly.toml builds the pages for the chain the server uses", async () => {
  const toml = Bun.TOML.parse(await Bun.file(`${import.meta.dir}/../../fly.toml`).text()) as {
    env: Record<string, string>;
    build: { args?: Record<string, string> };
  };
  expect(toml.build.args?.VITE_CHAIN_ID).toBe(toml.env.CHAIN_ID);
  expect(toml.build.args?.VITE_RPC_URL).toBe(toml.env.RPC_URL);
});
