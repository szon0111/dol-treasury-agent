import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { getAddress, type Address, type Hex } from "viem";
import { ipv4Fetch } from "./ipv4fetch";
import { HspError, type CartMandate, type ChainConfig, type HspClient, type HspStatus, type PaymentQuery, type Prepared, type TypedDataLike } from "./types";

/** Input fields this module sends to each tool (from the live schema that HSP returned on 1 December 2026 (tools/list; HashKey material, not published)). */
export const TOOL_INPUTS = {
  get_chain_config: [],
  create_order: ["merchant_name", "pay_to", "cart_mandate"],
  get_order: ["flow_id"],
  prepare_payment: ["flow_id", "payer", "protocol"],
  finalize_payment: ["signature", "cart_hash", "payment_payload", "payment_mandate_contents"],
  estimate_fee: ["payment_request_id", "payment_payload", "merchant_name"],
  submit_payment: ["payment_mandate_json"],
  query_payment: ["flow_id", "expected_merchant_name"],
} as const;

/** Which of HSP's networks and tokens Dol pays with (CHAIN_ID or HSP_CHAIN_ID, HSP_TOKEN_SYMBOL). */
export type ChainPick = { chainId: number; symbol: string };

/** get_chain_config lists every enabled network and token; this picks one of each. */
export function parseChainConfig(r: Record<string, unknown>, chainPick: ChainPick): ChainConfig {
  const networks = Array.isArray(r.networks) ? (r.networks as Record<string, unknown>[]) : [];
  const tokens = Array.isArray(r.tokens) ? (r.tokens as Record<string, unknown>[]) : [];
  const net = networks.find((n) => Number(n.chain_id) === chainPick.chainId);
  if (!net) throw new HspError(`HSP lists no network with chain ID ${chainPick.chainId}`);
  const tok = tokens.find((t) => Number(t.chain_id) === chainPick.chainId && String(t.symbol) === chainPick.symbol);
  if (!tok) throw new HspError(`HSP lists no ${chainPick.symbol} token on chain ${chainPick.chainId}`);
  const protocol = String(tok.payment_protocol);
  if (protocol !== "eip3009" && protocol !== "permit2") throw new HspError(`unknown payment_protocol ${protocol}`);
  return {
    network: String(net.name),
    chainId: chainPick.chainId,
    token: getAddress(String(tok.address)),
    decimals: Number(tok.decimals),
    protocol,
    symbol: chainPick.symbol,
  };
}

type ToolInfo = { name: string; inputSchema: { properties?: Record<string, unknown> } };

export function schemaProblems(tools: ToolInfo[]): string[] {
  const problems: string[] = [];
  for (const [name, fields] of Object.entries(TOOL_INPUTS)) {
    const t = tools.find((x) => x.name === name);
    if (!t) {
      problems.push(`missing tool ${name}`);
      continue;
    }
    for (const f of fields) if (!(f in (t.inputSchema.properties ?? {}))) problems.push(`${name}: no input field ${f}`);
  }
  return problems;
}

/**
 * An answer this module cannot read. Not an HspError: HSP may have acted on the
 * call, so the payer must not treat it as a clean refusal and repeat it.
 */
export class HspAnswerError extends Error {}

function pick(obj: Record<string, unknown>, ...names: string[]): unknown {
  for (const n of names) if (obj[n] !== undefined) return obj[n];
  throw new HspAnswerError(`HSP answer has none of ${names.join(", ")}; keys: ${Object.keys(obj).join(", ")}`);
}

function toDate(v: unknown): Date {
  if (typeof v === "number" || (typeof v === "string" && /^\d+$/.test(v))) {
    const n = Number(v);
    return new Date(n < 1e12 ? n * 1000 : n);
  }
  return new Date(String(v));
}

/** HSP over MCP. On connection it checks the live schemas and stops on any difference (gap C5). */
export class LiveHsp implements HspClient {
  private readonly client = new Client({ name: "dol-treasury", version: "0.2.0" });
  private chainPick: ChainPick = { chainId: 0, symbol: "USDC" };

  static async connect(transport: Transport, log: (s: string) => void = console.error, chainPick?: ChainPick): Promise<LiveHsp> {
    const h = new LiveHsp();
    if (chainPick) h.chainPick = chainPick;
    await h.client.connect(transport);
    const { tools } = await h.client.listTools();
    const problems = schemaProblems(tools as ToolInfo[]);
    if (problems.length > 0) {
      log(`HSP schema mismatch:\n${problems.join("\n")}\nLive schemas:\n${JSON.stringify(tools, null, 2)}`);
      throw new HspError(`HSP schema mismatch: ${problems.join("; ")}`);
    }
    return h;
  }

  /** HSP allowlists only the IPv4 egress, so the default fetch connects over IPv4. */
  static http(url: string, fetchImpl: typeof fetch = ipv4Fetch, chainPick?: ChainPick): Promise<LiveHsp> {
    return LiveHsp.connect(new StreamableHTTPClientTransport(new URL(url), { fetch: fetchImpl }), undefined, chainPick);
  }

  private async call(name: keyof typeof TOOL_INPUTS, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const r = await this.client.callTool({ name, arguments: args });
    const text = (r.content as { type: string; text?: string }[]).find((c) => c.type === "text")?.text ?? "";
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      body = { text };
    }
    if (r.isError) {
      const code = body.code ?? body.error_code ?? body.gateway_code ?? text.match(/\b(\d{5})\b/)?.[1];
      throw new HspError(`${name} failed: ${text}`, code === undefined ? undefined : String(code));
    }
    return body;
  }

  async getChainConfig(): Promise<ChainConfig> {
    return parseChainConfig(await this.call("get_chain_config", {}), this.chainPick);
  }

  async createOrder(i: { merchantName: string; payTo: Address; cartMandate: CartMandate }) {
    const b = await this.call("create_order", { merchant_name: i.merchantName, pay_to: i.payTo, cart_mandate: i.cartMandate });
    return { flowId: String(pick(b, "flow_id")), paymentRequestId: String(pick(b, "payment_request_id")) };
  }

  getOrder(flowId: string) {
    return this.call("get_order", { flow_id: flowId });
  }

  /** Not called by the payer: prepare_payment locks the quote. */
  estimateFee(i: { paymentRequestId: string; paymentPayloadBase64: string; merchantName: string }) {
    return this.call("estimate_fee", { payment_request_id: i.paymentRequestId, payment_payload: i.paymentPayloadBase64, merchant_name: i.merchantName });
  }

  async preparePayment(i: { flowId: string; payer: Address; protocol: ChainConfig["protocol"] }): Promise<Prepared> {
    const b = await this.call("prepare_payment", { flow_id: i.flowId, payer: i.payer, protocol: i.protocol });
    return {
      eip712: pick(b, "eip712") as TypedDataLike,
      tokenTotalRaw: BigInt(String(pick(b, "token_total_raw"))),
      quoteExpiresAt: toDate(pick(b, "quote_expires_at")),
      cartHash: String(pick(b, "cart_hash")),
      paymentPayload: pick(b, "payment_payload"),
      paymentMandateContents: pick(b, "payment_mandate_contents"),
      payTo: getAddress(String(pick(b, "pay_to"))),
    };
  }

  async finalizePayment(i: { flowId: string; signature: Hex; cartHash: string; paymentPayload: unknown; paymentMandateContents: unknown }) {
    // The live tool has no flow_id: the payload and the mandate contents carry the order.
    const b = await this.call("finalize_payment", {
      signature: i.signature,
      cart_hash: i.cartHash,
      payment_payload: i.paymentPayload,
      payment_mandate_contents: i.paymentMandateContents,
    });
    const m = pick(b, "payment_mandate_json");
    return { paymentMandateJson: typeof m === "string" ? m : JSON.stringify(m) };
  }

  async submitPayment(i: { paymentMandateJson: string }) {
    const b = await this.call("submit_payment", { payment_mandate_json: i.paymentMandateJson });
    // The Gateway's answer is in `data`; a status is read only if it is there (never made up).
    const d = b.data && typeof b.data === "object" ? (b.data as Record<string, unknown>) : {};
    return { status: typeof d.status === "string" && d.status ? d.status : null };
  }

  async queryPayment(i: { flowId: string; expectedMerchantName: string }): Promise<PaymentQuery> {
    const b = await this.call("query_payment", { flow_id: i.flowId, expected_merchant_name: i.expectedMerchantName });
    // Status and attribution are top level; the hash and the reason are in the payment record.
    const p = b.payment && typeof b.payment === "object" ? (b.payment as Record<string, unknown>) : {};
    return {
      status: pick(b, "status") as HspStatus,
      txSignature: p.tx_signature as string | undefined,
      attributionVerified: b.attribution_verified as boolean | undefined,
      statusReason: p.status_reason as string | undefined,
    };
  }
}
