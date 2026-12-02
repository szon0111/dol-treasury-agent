import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { formatUnits, zeroHash, type Hex } from "viem";
import { isRevert, revertName, type Payment, type Treasury } from "../chain/treasury";
import type { Db } from "../db/client";
import { releaseLock, takeLock } from "../db/locks";
import { invoices, type Invoice, type InvoicePatch } from "../db/schema";
import { safeError } from "../errors";
import { orderProblem, typedDataProblem } from "./checkTypedData";
import { buildCartMandate } from "../hsp/cart";
import { logged, toJson } from "../hsp/log";
import { HspError, signatureDeadline, type ChainConfig, type HspClient, type PaymentQuery, type Prepared } from "../hsp/types";

export interface PayerOptions {
  db: Db;
  chain: Treasury;
  hsp: HspClient;
  chainConfig: ChainConfig;
  merchantName: string;
  /** Lock owner: one value per process (gap C4). */
  owner: string;
  now?: () => Date;
  /** query_payment interval. 15 s (CLAUDE.md payer step 6). */
  pollMs?: number;
  /** A quote this close to expiry counts as expired before signing. */
  quoteMarginMs?: number;
  /** Gap D3 case 4: after two renewals, stop. */
  maxRenewals?: number;
  /** Gap D3 case 6: the first attempt plus 3 retries. */
  maxSettleAttempts?: number;
  /**
   * Gap D2 fallback: the treasury chain is not the payment chain, so the agent's
   * balance here says nothing about the HSP payment. Never return automatically.
   */
  splitNetworks?: boolean;
}

const ACTIVE_STEPS = ["ordered", "released", "signed", "submitted"];
/** Server clock against block time: return or renew only this long after a signature deadline. */
const DEADLINE_MARGIN_MS = 45_000;
/** Clean HSP refusals of create_order or prepare_payment before the invoice is marked stuck. */
const MAX_REFUSALS = 3;
const FINAL = new Set(["payment-safe", "payment-finalized"]);

/**
 * CLAUDE.md "Payer job, in order". The chain decides first, then HSP, then the
 * database (gap C4). A signature exists only for a release that this process
 * made and saw succeed, so a restart never signs an old quote.
 */
export class Payer {
  private readonly prepared = new Map<string, Prepared>();
  private readonly refusals = new Map<string, number>();

  constructor(private readonly o: PayerOptions) {}

  private now() {
    return this.o.now?.() ?? new Date();
  }

  async tick(): Promise<void> {
    const rows = await this.o.db
      .select({ id: invoices.id })
      .from(invoices)
      .where(
        and(
          inArray(invoices.contractState, ["approved", "released"]),
          or(isNull(invoices.payerStep), inArray(invoices.payerStep, ACTIVE_STEPS)),
        ),
      );
    for (const r of rows) {
      try {
        await this.advance(r.id as Hex);
      } catch (e) {
        await this.set(r.id as Hex, { statusReason: `payer error: ${safeError(e)}` });
      }
    }
  }

  async advance(id: Hex): Promise<void> {
    if (!(await takeLock(this.o.db, id, this.o.owner))) return;
    try {
      const p = await this.o.chain.getPayment(id);
      let row = await this.row(id);

      if (p.state === "Paid") {
        await this.set(id, { contractState: "paid", payerStep: "settled", paymentTxHash: row.paymentTxHash ?? p.txHash });
        return;
      }

      if (p.state === "Approved") {
        const step = row.payerStep;
        if (step === "returned" || step === "stuck") return;
        if (step === "signed" || step === "submitted") {
          await this.set(id, { payerStep: "stuck", statusReason: "the chain shows Approved after the payment was signed; check HSP before any retry" });
          return;
        }
        if (step === "released") {
          await this.set(id, { payerStep: "ordered", contractState: "approved" });
          row = await this.row(id);
        }
        // v0.3: no new HSP order outside Operating. WoundDown is final, so the invoice stops here;
        // a release already open still settles or returns through the Released branch below.
        const phase = await this.o.chain.phase();
        if (phase !== "Operating") {
          await this.set(id, { payerStep: "stuck", statusReason: `the treasury is in phase ${phase}: no new payment. Backers withdraw their shares.` });
          return;
        }
        // One release at a time: wait quietly instead of preparing a quote on every tick.
        if ((await this.o.chain.openRelease()) !== zeroHash) return;
        if (!row.flowId) {
          await this.createOrder(id, p);
          row = await this.row(id);
          if (!row.flowId) return; // refused and marked stuck
        }
        if (await this.prepareAndRelease(id, row)) await this.signAndSubmit(id);
        return;
      }

      if (p.state === "Released") {
        const step = row.payerStep;
        if (step === "signed" || step === "submitted") {
          try {
            if (step === "signed") await this.resumeSigned(id);
            else await this.poll(id);
          } catch (e) {
            // Gap D3 case 3: an unclear answer gets the same exit as payment-timeout.
            if (this.signatureExpired(await this.row(id))) await this.returnWhenSafe(id, `HSP gave no clear answer: ${safeError(e)}`, true);
            throw e;
          }
          const after = await this.row(id);
          if ((after.payerStep === "signed" || after.payerStep === "submitted") && !FINAL.has(after.hspStatus ?? "") && this.signatureExpired(after)) {
            await this.returnWhenSafe(id, `HSP status ${after.hspStatus} after the signature deadline`, true);
          }
          return;
        }
        if (step === "stuck" || step === "returned" || step === "settled") return;
        if (this.prepared.has(id)) return void (await this.signAndSubmit(id));
        if (row.signedAt) {
          // finalize_payment may have accepted this signature (gap D3 case 5): never sign a second quote.
          if (!this.signatureExpired(row)) return;
          if (row.hspStatus === "quote-expired" && !this.o.splitNetworks) {
            const held = await this.o.chain.tokenBalance(this.o.chain.agent.address);
            if (held >= p.releasedAmount) {
              await this.renewQuote(id, "HSP code 30043 at finalize_payment");
              return;
            }
          }
          await this.returnWhenSafe(id, "finalize_payment gave no clear answer", true);
          return;
        }
        await this.renewQuote(id, "restarted after release and before signing");
      }
      // None, Voting, Rejected: nothing to pay.
    } finally {
      await releaseLock(this.o.db, id, this.o.owner);
    }
  }

  // Payer step 2: the order is built from the on-chain record (SPEC.md:150).
  private async createOrder(id: Hex, p: Payment): Promise<void> {
    const amountUsd = formatUnits(p.amount, this.o.chainConfig.decimals);
    const req = {
      merchantName: this.o.merchantName,
      payTo: p.payee,
      cartMandate: buildCartMandate({ invoiceId: id, amountUsd, payTo: p.payee, config: this.o.chainConfig, now: this.now() }),
    };
    try {
      const res = await logged(this.o.db, id, "create_order", req, () => this.o.hsp.createOrder(req));
      await this.set(id, { flowId: res.flowId, paymentRequestId: res.paymentRequestId, payerStep: "ordered" });
    } catch (e) {
      if (e instanceof HspError && (await this.refused(id, "create_order", e))) return;
      if (!(e instanceof HspError)) {
        await this.set(id, {
          payerStep: "stuck",
          statusReason: `create_order gave no clear answer (${safeError(e)}). Check HSP for an order with contents.id ${id} before bun run retry.`,
        });
      }
      throw e;
    }
  }

  // Payer steps 3 and 4: prepare, keep token_total_raw and the expiry, then release.
  private async prepareAndRelease(id: Hex, row: Invoice): Promise<boolean> {
    // Payer step 1: the payee comes from the chain, not the database.
    const p = await this.o.chain.getPayment(id);
    // The live create_order description: read the order back before signing.
    const order = await logged(this.o.db, id, "get_order", { flowId: row.flowId! }, () => this.o.hsp.getOrder(row.flowId!));
    const op = orderProblem(order, { payee: p.payee, config: this.o.chainConfig });
    if (op) {
      await this.set(id, { payerStep: "stuck", statusReason: `refusing to sign: ${op}` });
      return false;
    }
    const req = { flowId: row.flowId!, payer: this.o.chain.agent.address, protocol: this.o.chainConfig.protocol };
    let prep: Prepared;
    try {
      prep = await logged(this.o.db, id, "prepare_payment", req, () => this.o.hsp.preparePayment(req));
    } catch (e) {
      if (e instanceof HspError && e.code === "40400") {
        await this.set(id, { payerStep: "stuck", statusReason: `HSP does not know flow ${row.flowId}; check HSP, then bun run retry ${id}` });
        return false;
      }
      if (e instanceof HspError && (await this.refused(id, "prepare_payment", e))) return false;
      throw e;
    }
    const cap = await this.o.chain.releaseCap(id);
    if (prep.tokenTotalRaw > cap) {
      await this.set(id, { payerStep: "stuck", statusReason: `HSP quote ${prep.tokenTotalRaw} is above the release cap ${cap}` });
      return false;
    }
    const problem = typedDataProblem(prep, { agent: this.o.chain.agent.address, payee: p.payee, config: this.o.chainConfig, nowMs: this.now().getTime() });
    if (problem) {
      await this.set(id, { payerStep: "stuck", statusReason: `refusing to sign: ${problem}` });
      return false;
    }
    await this.set(id, {
      tokenTotalRaw: prep.tokenTotalRaw.toString(),
      quoteExpiresAt: prep.quoteExpiresAt,
      signatureValidBefore: signatureDeadline(prep.eip712),
      prepareJson: toJson(prep),
    });
    const hash = await this.o.chain.release(id, prep.tokenTotalRaw);
    this.prepared.set(id, prep);
    await this.set(id, { releaseTxHash: hash, payerStep: "released", contractState: "released" });
    return true;
  }

  // Payer steps 5 and 6: sign inside the same quote, finalize, submit.
  private async signAndSubmit(id: Hex): Promise<void> {
    const prep = this.prepared.get(id);
    this.prepared.delete(id); // never reuse a signature or a quote
    if (!prep) throw new Error("no prepared quote in this process");
    const p = await this.o.chain.getPayment(id);
    if (p.state !== "Released" || p.releasedAmount !== prep.tokenTotalRaw) {
      throw new Error(`refusing to sign: on-chain state ${p.state}, released ${p.releasedAmount}, quote ${prep.tokenTotalRaw}`);
    }
    if (this.now().getTime() > prep.quoteExpiresAt.getTime() - (this.o.quoteMarginMs ?? 20_000)) {
      await this.renewQuote(id, "quote expired before signing");
      return;
    }
    const signature = await this.o.chain.agent.signTypedData(prep.eip712 as never);
    const row = await this.row(id);
    const req = {
      flowId: row.flowId!,
      signature,
      cartHash: prep.cartHash,
      paymentPayload: prep.paymentPayload,
      paymentMandateContents: prep.paymentMandateContents,
    };
    // Recorded before the call: from here on HSP may hold a usable signature (gap D3 case 5).
    await this.set(id, { signedAt: this.now() });
    let fin: { paymentMandateJson: string };
    try {
      fin = await logged(this.o.db, id, "finalize_payment", req, () => this.o.hsp.finalizePayment(req));
    } catch (e) {
      if (e instanceof HspError && e.code === "30043") {
        // HSP has seen the signature. Renew only after it can no longer be used.
        await this.set(id, { hspStatus: "quote-expired", statusReason: "HSP code 30043 at finalize_payment; waiting for the signature deadline" });
        return;
      }
      throw e;
    }
    await this.set(id, { paymentMandateJson: fin.paymentMandateJson, payerStep: "signed" });
    await this.submit(id);
  }

  /** Gap C4 order after a restart: ask HSP first, submit only if HSP does not know the payment. */
  private async resumeSigned(id: Hex): Promise<void> {
    const row = await this.row(id);
    const req = { flowId: row.flowId!, expectedMerchantName: this.o.merchantName };
    try {
      await logged(this.o.db, id, "query_payment", req, () => this.o.hsp.queryPayment(req));
    } catch (e) {
      if (e instanceof HspError && e.code === "40400") return this.submit(id);
      throw e;
    }
    await this.set(id, { payerStep: "submitted" });
    await this.poll(id);
  }

  private async submit(id: Hex): Promise<void> {
    const row = await this.row(id);
    const req = { paymentMandateJson: row.paymentMandateJson! };
    const res = await logged(this.o.db, id, "submit_payment", req, () => this.o.hsp.submitPayment(req));
    await this.set(id, { payerStep: "submitted", submittedAt: this.now(), hspStatus: res.status });
    await this.poll(id);
  }

  private async poll(id: Hex): Promise<void> {
    const row = await this.row(id);
    const now = this.now();
    if (row.lastPolledAt && now.getTime() - row.lastPolledAt.getTime() < (this.o.pollMs ?? 15_000)) return;
    const req = { flowId: row.flowId!, expectedMerchantName: this.o.merchantName };
    const q = await logged(this.o.db, id, "query_payment", req, () => this.o.hsp.queryPayment(req));
    await this.set(id, {
      hspStatus: q.status,
      lastPolledAt: now,
      attributionVerified: q.attributionVerified ?? null,
      ...(q.statusReason ? { statusReason: q.statusReason } : {}),
    });
    if (q.status === "payment-safe" || q.status === "payment-finalized") return this.settle(id, q);
    if (q.status === "payment-failed") return this.returnWhenSafe(id, "HSP reported payment-failed", false);
    if (q.status === "payment-timeout") return this.returnWhenSafe(id, "HSP reported payment-timeout", true);
  }

  // Payer step 7. Never record without attribution or a real 32-byte hash.
  private async settle(id: Hex, q: PaymentQuery): Promise<void> {
    if (q.attributionVerified !== true) {
      await this.set(id, { payerStep: "stuck", statusReason: "HSP reports the payment without attribution_verified; nothing recorded" });
      return;
    }
    if (!q.txSignature || !/^0x[0-9a-fA-F]{64}$/.test(q.txSignature)) {
      await this.set(id, { payerStep: "stuck", statusReason: `tx_signature is not 32 bytes of hex: ${q.txSignature}` });
      return;
    }
    try {
      const hash = await this.o.chain.recordSettlement(id, q.txSignature as Hex);
      await this.set(id, { payerStep: "settled", contractState: "paid", paymentTxHash: q.txSignature, settleTxHash: hash });
    } catch (e) {
      if (revertName(e) !== "PayeeNotCredited") throw e;
      const attempts = (await this.row(id)).settleAttempts + 1;
      const done = attempts >= (this.o.maxSettleAttempts ?? 4);
      await this.set(id, {
        settleAttempts: attempts,
        ...(done ? { payerStep: "stuck", statusReason: `PayeeNotCredited after ${attempts} attempts (gap D3 case 6)` } : {}),
      });
    }
  }

  // Gap D3 cases 1 and 3: return only after the signature can no longer be used.
  private async returnWhenSafe(id: Hex, reason: string, onlyIfAgentHolds: boolean): Promise<void> {
    const row = await this.row(id);
    if (!this.signatureExpired(row)) return;
    if (onlyIfAgentHolds) {
      if (this.o.splitNetworks) {
        await this.set(id, { payerStep: "stuck", statusReason: `${reason}; split networks: the agent balance cannot show whether HSP paid, so the founder decides` });
        return;
      }
      const p = await this.o.chain.getPayment(id);
      if ((await this.o.chain.tokenBalance(this.o.chain.agent.address)) < p.releasedAmount) {
        if (row.payerStep === "released") {
          await this.set(id, { payerStep: "stuck", statusReason: `${reason}; the funds left the agent wallet, so HSP may have paid. Check flow ${row.flowId}.` });
        }
        return; // submitted: keep polling the same payment
      }
    }
    try {
      const hash = await this.o.chain.returnFunds(id);
      await this.set(id, {
        payerStep: "returned",
        contractState: "approved",
        returnTxHash: hash,
        statusReason: `${reason}; funds returned to the treasury. Founder: bun run retry ${id}`,
      });
    } catch (e) {
      if (!isRevert(e)) throw e; // RPC trouble: the next tick tries again
      await this.set(id, { payerStep: "stuck", statusReason: `${reason}; returnFunds reverted: ${safeError(e)}` });
    }
  }

  // Gap D3 case 4: return, then prepare again for the same order.
  private async renewQuote(id: Hex, reason: string): Promise<void> {
    const row = await this.row(id);
    let hash: Hex;
    try {
      hash = await this.o.chain.returnFunds(id);
    } catch (e) {
      if (!isRevert(e)) throw e; // RPC trouble: the next tick tries again
      await this.set(id, { payerStep: "stuck", statusReason: `${reason}; returnFunds reverted: ${safeError(e)}` });
      return;
    }
    const renewals = row.renewals + 1;
    const cleared: InvoicePatch = {
      contractState: "approved",
      returnTxHash: hash,
      renewals,
      tokenTotalRaw: null,
      quoteExpiresAt: null,
      signatureValidBefore: null,
      prepareJson: null,
      paymentMandateJson: null,
      signedAt: null,
      hspStatus: null,
    };
    if (renewals > (this.o.maxRenewals ?? 2)) {
      await this.set(id, { ...cleared, payerStep: "stuck", statusReason: `${reason}; stopped after ${renewals - 1} quote renewals (gap D3 case 4)` });
    } else {
      await this.set(id, { ...cleared, payerStep: "ordered", statusReason: reason });
    }
  }

  private signatureExpired(row: Invoice): boolean {
    return !!row.signatureValidBefore && this.now().getTime() > row.signatureValidBefore.getTime() + DEADLINE_MARGIN_MS;
  }

  /** Counts a clean refusal; after MAX_REFUSALS marks the invoice stuck and returns true. */
  private async refused(id: Hex, tool: string, e: HspError): Promise<boolean> {
    const key = `${id}:${tool}`;
    const n = (this.refusals.get(key) ?? 0) + 1;
    this.refusals.set(key, n);
    if (n < MAX_REFUSALS) return false;
    this.refusals.delete(key);
    await this.set(id, { payerStep: "stuck", statusReason: `HSP refused ${tool} ${n} times (${e.code ?? "no code"}: ${safeError(e)})` });
    return true;
  }

  private async row(id: Hex): Promise<Invoice> {
    const [r] = await this.o.db.select().from(invoices).where(eq(invoices.id, id));
    if (!r) throw new Error(`no invoice ${id}`);
    return r;
  }

  private async set(id: Hex, patch: InvoicePatch): Promise<void> {
    await this.o.db.update(invoices).set(patch).where(eq(invoices.id, id));
  }
}

/** Gap D3 case 2: the founder's command creates one new order. */
export async function founderRetry(db: Db, chain: Treasury, id: Hex): Promise<string> {
  const p = await chain.getPayment(id);
  if (p.state !== "Approved") throw new Error(`on-chain state is ${p.state}, not Approved`);
  const phase = await chain.phase();
  if (phase !== "Operating") throw new Error(`the treasury is in phase ${phase}: no new payment`);
  const held = await chain.tokenBalance(chain.agent.address);
  if (held !== 0n) throw new Error(`the agent wallet holds ${held} token units; it must hold zero`);
  const [row] = await db.select().from(invoices).where(eq(invoices.id, id));
  if (!row || (row.payerStep !== "returned" && row.payerStep !== "stuck")) throw new Error("the invoice is not returned or stuck");
  await db
    .update(invoices)
    .set({
      flowId: null,
      paymentRequestId: null,
      payerStep: null,
      hspStatus: null,
      renewals: 0,
      settleAttempts: 0,
      tokenTotalRaw: null,
      quoteExpiresAt: null,
      signatureValidBefore: null,
      prepareJson: null,
      paymentMandateJson: null,
      signedAt: null,
      lastPolledAt: null,
      statusReason: "founder retry: the payer creates one new order",
    })
    .where(eq(invoices.id, id));
  return `invoice ${id} is ready for one new order`;
}
