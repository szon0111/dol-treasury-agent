// Plan 5: the guest invoice desk. Anyone with the desk code (a judge with the QR code) can bill the
// treasury. Every guest invoice is above the budget left, so the contract sends it to a backer vote:
// a guest can be paid only if backers holding most of the money approve.
import { timingSafeEqual } from "node:crypto";
import { and, eq, gt, or } from "drizzle-orm";
import { Hono } from "hono";
import { formatUnits } from "viem";
import { z } from "zod";
import { invoices } from "../db/schema";
import { parseUsd } from "../money";
import { RateLimiter } from "./auth";
import { createInvoice, type AppDeps } from "./vendor";

const GuestBody = z.object({ code: z.string().max(200).optional(), payee: z.string().optional(), amount: z.string(), purpose: z.string().max(500) });
const OPEN_PENDING_MS = 2 * 60_000;

function sameCode(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export const guestDeskOn = (d: AppDeps) => !!(d.cfg.GUEST_DESK_MAX_USD && d.cfg.GUEST_DESK_CODE);

export function guestRoutes(d: AppDeps): Hono {
  const r = new Hono();
  const perIp = new RateLimiter(d.cfg.GUEST_RATE_LIMIT_PER_HOUR);
  const all = new RateLimiter(20); // protects the server's gas (Fable fix 6)
  let queue: Promise<unknown> = Promise.resolve(); // one guest invoice at a time (Fable fix 5)

  r.post("/guest/invoices", async (c) => {
    const max = d.cfg.GUEST_DESK_MAX_USD;
    const code = d.cfg.GUEST_DESK_CODE;
    if (!max || !code) return c.json({ error: "the guest desk is closed" }, 404);
    const input = await c.req.json().catch(() => null);
    const parsed = GuestBody.safeParse(input);
    if (!parsed.success) return c.json({ error: "body must have amount and purpose (at most 500 characters); payee is optional" }, 400);
    if (!parsed.data.code || !sameCode(parsed.data.code, code)) return c.json({ error: "wrong desk code" }, 403);
    // fly-client-ip is set by Fly's proxy; any other header can be set by the client (Fable fix 6).
    const ip = `guest:${c.req.header("fly-client-ip") ?? "local"}`;
    if (!perIp.wouldAllow(ip) || !all.wouldAllow("guest:all")) return c.json({ error: "the guest desk is busy; try again later" }, 429);
    const payee = parsed.data.payee ?? d.cfg.GUEST_DEFAULT_PAYEE;
    if (!payee) return c.json({ error: "payee is required" }, 400);

    const run = queue.then(async () => {
      const since = new Date(Date.now() - OPEN_PENDING_MS);
      const open = await d.db
        .select({ id: invoices.id })
        .from(invoices)
        .where(and(eq(invoices.vendorKeyId, "guest"), or(eq(invoices.contractState, "voting"), and(eq(invoices.contractState, "pending"), gt(invoices.createdAt, since)))));
      if (open.length > 0) return { status: 409, body: { error: "a guest invoice is already open; wait until it is decided" } };
      return createInvoice(d, { payee, amount: parsed.data.amount, purpose: parsed.data.purpose }, {
        kid: "guest",
        guard: async (raw) => {
          if (raw > parseUsd(max, d.decimals)) return { status: 422, body: { error: `the guest desk accepts at most ${max} USD` } };
          // Inside the budget the contract approves with no vote. A guest must always face the vote.
          // The budget left only rises at a new 30-day period, so this check stays true until the transaction.
          const left = await d.chain.budgetLeft();
          if (raw <= left) return { status: 422, body: { error: `a guest invoice must be more than the budget left (${formatUnits(left, d.decimals)} USD), so that backers vote on it` } };
          return null;
        },
      });
    });
    queue = run.catch(() => {});
    const res = await run;
    if (res.status === 201) {
      perIp.record(ip);
      all.record("guest:all");
    }
    return c.json(res.body, res.status as never);
  });

  return r;
}

