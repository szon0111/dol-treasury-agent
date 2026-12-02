import type { Address, Hex } from "viem";

export interface ChainConfig {
  network: string;
  chainId: number;
  token: Address;
  decimals: number;
  protocol: "eip3009" | "permit2";
  symbol: string;
}

export interface TypedDataLike {
  domain: Record<string, unknown>;
  types: Record<string, readonly { name: string; type: string }[]>;
  primaryType: string;
  message: Record<string, unknown>;
}

export interface Prepared {
  eip712: TypedDataLike;
  tokenTotalRaw: bigint;
  quoteExpiresAt: Date;
  cartHash: string;
  paymentPayload: unknown;
  paymentMandateContents: unknown;
  /** HSP's recipient for this order (prepare_payment pay_to). */
  payTo: Address;
}

export type CartMandate = Record<string, unknown>;

export type HspStatus =
  | "payment-required"
  | "payment-submitted"
  | "payment-verified"
  | "payment-processing"
  | "payment-included"
  | "payment-timeout"
  | "payment-safe"
  | "payment-finalized"
  | "payment-failed";

export interface PaymentQuery {
  status: HspStatus;
  txSignature?: string;
  attributionVerified?: boolean;
  statusReason?: string;
}

export class HspError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
    this.name = "HspError";
  }
}

/** The deadline inside the signed EIP-712 data (gap C4 `signature_valid_before`). */
export function signatureDeadline(eip712: TypedDataLike): Date {
  const v = eip712.message.validBefore ?? eip712.message.deadline;
  if (v === undefined) throw new HspError("EIP-712 data has no validBefore or deadline");
  return new Date(Number(BigInt(v as string | bigint)) * 1000);
}

/** The eight HSP tools (CLAUDE.md "HSP rules"). Field names follow the live schema that HSP returned on 1 December 2026 (tools/list; HashKey material, not published). */
export interface HspClient {
  getChainConfig(): Promise<ChainConfig>;
  createOrder(i: { merchantName: string; payTo: Address; cartMandate: CartMandate }): Promise<{ flowId: string; paymentRequestId: string }>;
  getOrder(flowId: string): Promise<unknown>;
  preparePayment(i: { flowId: string; payer: Address; protocol: ChainConfig["protocol"] }): Promise<Prepared>;
  finalizePayment(i: {
    flowId: string;
    signature: Hex;
    cartHash: string;
    paymentPayload: unknown;
    paymentMandateContents: unknown;
  }): Promise<{ paymentMandateJson: string }>;
  estimateFee(i: { paymentRequestId: string; paymentPayloadBase64: string; merchantName: string }): Promise<unknown>;
  submitPayment(i: { paymentMandateJson: string }): Promise<{ status: string | null }>;
  queryPayment(i: { flowId: string; expectedMerchantName: string }): Promise<PaymentQuery>;
}
