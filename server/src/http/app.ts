import { and, eq, inArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import pkg from "../../package.json";
import { invoices } from "../db/schema";
import { serveStatic } from "hono/bun";
import { backerRoutes } from "./backer";
import { guestRoutes } from "./guest";
import { vendorRoutes, type AppDeps } from "./vendor";

export type { AppDeps } from "./vendor";

export function createApp(d: AppDeps): Hono {
  const app = new Hono();
  app.get("/healthz", (c) => c.json({ ok: true }));
  // For an operator and for the page footer: is the chain moving, is the payer running, is anything stuck.
  app.get("/status", async (c) => {
    const [block, counts] = await Promise.all([
      d.chain.latestBlock(),
      d.db
        .select({
          open: sql<number>`count(*) filter (where ${inArray(invoices.contractState, ["pending", "voting", "approved", "released"])})`,
          stuck: sql<number>`count(*) filter (where ${and(eq(invoices.payerStep, "stuck"))})`,
        })
        .from(invoices),
    ]);
    return c.json({
      version: pkg.version,
      hspMode: d.cfg.HSP_MODE,
      chainId: d.chain.chainId,
      chainHead: { number: Number(block.number), ageSeconds: Math.max(0, Math.round(Date.now() / 1000 - Number(block.timestamp))) },
      // Names only: an error message can hold an RPC URL or a database host; it stays in the server log.
      loop: { lastRunAt: d.ops?.lastRunAt ?? null, failing: Object.keys(d.ops?.failing ?? {}) },
      invoices: { open: Number(counts[0]?.open ?? 0), stuck: Number(counts[0]?.stuck ?? 0) },
    });
  });
  app.route("/", vendorRoutes(d));
  app.route("/", backerRoutes(d));
  app.route("/", guestRoutes(d));
  if (d.webDist) {
    const root = d.webDist;
    // Gap C6: one app serves the API and the built pages.
    app.get("/assets/*", serveStatic({ root }));
    app.get("/assets/*", (c) => c.notFound());
    // A mistyped API path must answer 404 JSON-style, not the page: vendor agents expect JSON.
    app.get("*", async (c, next) => (/^\/(api|invoices|proposals|backers|status)(\/|$)/.test(c.req.path) ? c.notFound() : next()));
    // Any other GET is a page route (/, /vote): the router in index.html takes over.
    app.get("*", async (c) => c.html(await Bun.file(`${root}/index.html`).text()));
  }
  return app;
}
