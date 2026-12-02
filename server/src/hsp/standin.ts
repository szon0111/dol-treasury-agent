import { toHex, verifyTypedData, type Address, type Hex } from "viem";
import { parseUsd } from "../money";
import { cartUsd } from "./cart";
import { HspError, type CartMandate, type ChainConfig, type HspClient, type PaymentQuery, type Prepared } from "./types";

const TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

interface Order {
  payTo: Address;
  amountRaw: bigint;
  merchantName: string;
  prepared?: Prepared & { payer: Address };
  usedSignatures: Set<string>;
  mandate?: string;
  submitted?: boolean;
  failed?: boolean;
  paidTx?: Hex;
}

export interface StandInOptions {
  chainId: number;
  token: Address;
  decimals: number;
  /** The real token transfer from the agent wallet that stands for HSP's payment. */
  pay: (to: Address, amount: bigint) => Promise<Hex>;
  now?: () => Date;
  feeBps?: number;
}

/**
 * Local stand-in for HSP (CLAUDE.md "HSP rules"). It checks the same things HSP
 * checks and moves real tokens, so the payer and the contract run unchanged.
 * Pages show "HSP stand-in: no real payment" while it is in use (gap C5).
 */
export class StandInHsp implements HspClient {
  readonly calls: string[] = [];
  readonly faults = { expireNextFinalize: false, failNextPayment: false, timeoutPolls: 0 };
  private readonly orders = new Map<string, Order>();
  private n = 0;

  constructor(private readonly o: StandInOptions) {}

  private now() {
    return this.o.now?.() ?? new Date();
  }
  private order(flowId: string): Order {
    const x = this.orders.get(flowId);
    if (!x) throw new HspError(`unknown flow_id ${flowId}`, "40400");
    return x;
  }

  async getChainConfig(): Promise<ChainConfig> {
    this.calls.push("get_chain_config");
    return { network: "standin", chainId: this.o.chainId, token: this.o.token, decimals: this.o.decimals, protocol: "eip3009", symbol: "USDC" };
  }

  async createOrder(i: { merchantName: string; payTo: Address; cartMandate: CartMandate }) {
    this.calls.push("create_order");
    if (!i.merchantName) throw new HspError("merchant_name is required");
    const value = cartUsd(i.cartMandate);
    const amountRaw = parseUsd(value, this.o.decimals);
    const fee = (amountRaw * BigInt(this.o.feeBps ?? 0)) / 10_000n;
    this.n += 1;
    // Random, so a restarted stand-in never hands out an old flow ID.
    const flowId = `standin_flow_${crypto.randomUUID()}`;
    this.orders.set(flowId, { payTo: i.payTo, amountRaw: amountRaw + fee, merchantName: i.merchantName, usedSignatures: new Set() });
    return { flowId, paymentRequestId: `standin_request_${this.n}` };
  }

  async getOrder(flowId: string) {
    this.calls.push("get_order");
    const o = this.order(flowId);
    return {
      flow_id: flowId,
      pay_to: o.payTo,
      amount_raw: o.amountRaw.toString(),
      submitted: o.submitted ?? false,
      method_data: [{ data: { pay_to: o.payTo, chain_id: this.o.chainId, contract_address: this.o.token } }],
    };
  }

  async estimateFee(_i: { paymentRequestId: string; paymentPayloadBase64: string; merchantName: string }) {
    this.calls.push("estimate_fee");
    return { fee_raw: "0" };
  }

  async preparePayment(i: { flowId: string; payer: Address; protocol: ChainConfig["protocol"] }): Promise<Prepared> {
    this.calls.push("prepare_payment");
    const o = this.order(i.flowId);
    if (o.submitted) throw new HspError("payment already submitted for this order", "40900");
    const quoteExpiresAt = new Date(this.now().getTime() + 5 * 60_000);
    const prepared: Prepared = {
      eip712: {
        domain: { name: "StandInUSD", version: "1", chainId: this.o.chainId, verifyingContract: this.o.token },
        types: TYPES,
        primaryType: "TransferWithAuthorization",
        message: {
          from: i.payer,
          to: o.payTo,
          value: o.amountRaw,
          validAfter: 0n,
          validBefore: BigInt(Math.floor(quoteExpiresAt.getTime() / 1000)),
          nonce: toHex(crypto.getRandomValues(new Uint8Array(32))),
        },
      },
      tokenTotalRaw: o.amountRaw,
      quoteExpiresAt,
      cartHash: `standin_cart_${i.flowId}`,
      paymentPayload: { flowId: i.flowId },
      paymentMandateContents: { flowId: i.flowId },
      payTo: o.payTo,
    };
    o.prepared = { ...prepared, payer: i.payer };
    return prepared;
  }

  async finalizePayment(i: { flowId: string; signature: Hex; cartHash: string; paymentPayload: unknown; paymentMandateContents: unknown }) {
    this.calls.push("finalize_payment");
    const o = this.order(i.flowId);
    const p = o.prepared;
    if (!p) throw new HspError("prepare_payment first");
    if (this.faults.expireNextFinalize) {
      this.faults.expireNextFinalize = false;
      throw new HspError("quote expired", "30043");
    }
    if (this.now() > p.quoteExpiresAt) throw new HspError("quote expired", "30043");
    if (o.usedSignatures.has(i.signature)) throw new HspError("signature already used", "30044");
    const ok = await verifyTypedData({ ...p.eip712, address: p.payer, signature: i.signature } as never);
    if (!ok) throw new HspError("signature does not match the payer", "30001");
    o.usedSignatures.add(i.signature);
    o.mandate = JSON.stringify({ flowId: i.flowId, value: p.tokenTotalRaw.toString(), signature: i.signature });
    return { paymentMandateJson: o.mandate };
  }

  async submitPayment(i: { paymentMandateJson: string }) {
    this.calls.push("submit_payment");
    const { flowId } = JSON.parse(i.paymentMandateJson) as { flowId: string };
    const o = this.order(flowId);
    if (o.mandate !== i.paymentMandateJson) throw new HspError("unknown payment mandate");
    if (o.submitted) return { status: "payment-submitted" };
    o.submitted = true;
    if (this.faults.failNextPayment) {
      this.faults.failNextPayment = false;
      o.failed = true;
      return { status: "payment-submitted" };
    }
    o.paidTx = await this.o.pay(o.payTo, o.prepared!.tokenTotalRaw);
    return { status: "payment-submitted" };
  }

  async queryPayment(i: { flowId: string; expectedMerchantName: string }): Promise<PaymentQuery> {
    this.calls.push("query_payment");
    const o = this.order(i.flowId);
    if (!o.submitted) throw new HspError("payment not submitted", "40400");
    if (o.failed) return { status: "payment-failed", statusReason: "stand-in: payment failed on request" };
    if (this.faults.timeoutPolls > 0) {
      this.faults.timeoutPolls -= 1;
      return { status: "payment-timeout" };
    }
    return { status: "payment-safe", txSignature: o.paidTx, attributionVerified: i.expectedMerchantName === o.merchantName };
  }
}
