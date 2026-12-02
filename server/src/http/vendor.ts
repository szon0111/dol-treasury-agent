import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { getAddress, isAddress, zeroAddress, type Hex } from "viem";
import { z } from "zod";
import { revertName, type Treasury } from "../chain/treasury";
import { safeError } from "../errors";
import type { Config } from "../config";
import type { Db } from "../db/client";
import { invoices } from "../db/schema";
import { syncOne } from "../jobs/sync";
import { newInvoiceId, parseUsd, purposeHash } from "../money";
import { authKey, keyId, RateLimiter } from "./auth";
import { invoiceRecord } from "./record";
import { payMd } from "./payMd";
import { publicView } from "./status";

export interface AppDeps {
  cfg: Config;
  db: Db;
  chain: Treasury;
  decimals: number;
  fetchIp?: () => Promise<string>;
  /** Absolute path of the built web pages (web/dist). Unset: no pages are served. */
  webDist?: string;
  /** Milliseconds to reuse chain reads for the page endpoints (/treasury, /backers). 0 or unset: no cache. */
  readCacheMs?: number;
  /** The background jobs' last run and failures, for GET /status. */
  ops?: { lastRunAt: string | null; failing: Record<string, string> };
}

const Body = z.object({ payee: z.string(), amount: z.string(), purpose: z.string().max(2000) });
export const INVOICE_ID = /^0x[0-9a-fA-F]{64}$/;

export interface CreateInvoiceOptions {
  kid: string;
  schema?: z.ZodType<{ payee: string; amount: string; purpose: string }>;
  schemaError?: string;
  /** Runs after the amount is parsed, before the row and the transaction. A result refuses the invoice. */
  guard?: (raw: bigint, payee: `0x${string}`) => Promise<{ status: number; body: object } | null>;
}

/** Gap B10 order: the row exists before requestPayment, so the sync job can always find it. */
export async function createInvoice(d: AppDeps, input: unknown, o: CreateInvoiceOptions): Promise<{ status: number; body: object }> {
  const parsed = (o.schema ?? Body).safeParse(input);
  if (!parsed.success) return { status: 400, body: { error: o.schemaError ?? "body must have payee, amount and purpose (at most 2000 characters)" } };
  const { payee, amount, purpose } = parsed.data;
  if (!isAddress(payee) || payee.toLowerCase() === zeroAddress) return { status: 400, body: { error: "payee must be a non-zero 0x address" } };
  let raw: bigint;
  try {
    raw = parseUsd(amount, d.decimals);
  } catch (e) {
    return { status: 400, body: { error: (e as Error).message } };
  }
  if (raw === 0n) return { status: 400, body: { error: "amount must be more than zero" } };
  // The agent, relayer, treasury, token and founder can never be a payee: with the agent as payee,
  // the release alone would raise the payee's balance and pass the checkPayee settlement check.
  const system = [d.chain.agent.address, d.chain.relayer.address, d.chain.address, await d.chain.token(), await d.chain.founder()].map((a) => getAddress(a));
  if (system.includes(getAddress(payee))) return { status: 422, body: { error: "this payee address is not allowed" } };
  const refused = await o.guard?.(raw, getAddress(payee));
  if (refused) return refused;

  const id = newInvoiceId();
  const ph = purposeHash(purpose);
  const to = getAddress(payee);
  // Gap B10: the row exists before the transaction, so the sync job can always find it.
  await d.db.insert(invoices).values({
    id, vendorKeyId: o.kid, payee: to, amountUsd: amount, amountRaw: raw.toString(), purpose, purposeHash: ph, contractState: "pending",
  });
  try {
    const tx = await d.chain.requestPayment(id, to, raw, ph);
    await d.db.update(invoices).set({ requestTxHash: tx }).where(eq(invoices.id, id));
  } catch (e) {
    const name = revertName(e);
    if (!name) {
      await d.db.update(invoices).set({ statusReason: `requestPayment unclear: ${safeError(e)}` }).where(eq(invoices.id, id));
      return { status: 502, body: { invoiceId: id, status: "pending", error: "the chain did not answer clearly; read the status URL" } };
    }
    await d.db.update(invoices).set({ contractState: "failed", statusReason: name }).where(eq(invoices.id, id));
    return { status: 422, body: { invoiceId: id, status: "failed", error: name } };
  }
  const p = await syncOne(d.db, d.chain, id);
  return { status: 201, body: {
      invoiceId: id,
      status: p.state === "Approved" ? "approved" : "voting",
      deadline: p.state === "Voting" ? new Date(Number(p.deadline) * 1000).toISOString() : null,
    } };
}

export function vendorRoutes(d: AppDeps): Hono {
  const r = new Hono();
  const limiter = new RateLimiter(d.cfg.VENDOR_RATE_LIMIT_PER_HOUR);

  r.get("/pay.md", (c) => c.body(payMd(d.cfg.PUBLIC_URL), 200, { "content-type": "text/markdown; charset=utf-8" }));

  r.post("/invoices", async (c) => {
    const key = authKey(c.req.header("authorization"), d.cfg.vendorKeys);
    if (!key) return c.json({ error: "missing or unknown vendor key; see /pay.md" }, 401);
    const kid = keyId(key);
    if (!limiter.allow(kid)) return c.json({ error: `rate limit: ${d.cfg.VENDOR_RATE_LIMIT_PER_HOUR} invoices per hour` }, 429);

    const r = await createInvoice(d, await c.req.json().catch(() => null), { kid });
    return c.json(r.body, r.status as never);
  });

  r.get("/invoices/:id", async (c) => {
    const id = c.req.param("id");
    if (!INVOICE_ID.test(id)) return c.json({ error: "invoice ID must be 0x followed by 64 hex characters" }, 400);
    const [row] = await d.db.select().from(invoices).where(eq(invoices.id, id.toLowerCase() as Hex));
    if (!row) return c.json({ error: "no such invoice" }, 404);
    return c.json(await invoiceRecord(d, row));
  });

  return r;
}
