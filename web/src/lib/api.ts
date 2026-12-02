import type { Address, Hex } from "viem";
import type { Money } from "./format";

export type Phase = "Funding" | "Closing" | "Operating" | "WoundDown";

/** v0.3: what a proposal decides. Governance records (milestone, windDown) have a zero payee. */
export type ProposalKind = "payment" | "milestone" | "windDown";

export interface Payment {
  invoiceId: Hex;
  status: string;
  payee: Address;
  amountUsd: string;
  purpose: string;
  deadline: string | null;
  paymentTxHash: string | null;
  statusReason: string | null;
  createdAt: string;
  votes?: VoteNote[];
  attributionVerified?: boolean | null;
}

/** A relayed vote's reason and mandate (Plan 5). Model or user text: plain text only. */
export interface VoteNote {
  voter: Address;
  /** v0.3: the delegate who cast and signed this vote, or null for a direct vote. */
  delegate?: Address | null;
  support: boolean;
  reason: string | null;
  mandate: string | null;
  agent: string | null;
  txHash: Hex;
  createdAt: string;
}

export interface Treasury {
  hspMode: "standin" | "live";
  banner: string | null;
  chainId: number;
  treasury: Address;
  token: Address;
  decimals: number;
  founder: Address;
  canMint: boolean;
  phase: Phase;
  closedAt: string | null;
  noticePeriod: number;
  monthlyBudget: Money;
  budgetLeft: Money;
  spentThisPeriod: Money;
  totalContributed: Money;
  treasuryBalance: Money;
  /** v0.3: token balance minus returnsHeld. The headline "Treasury balance". */
  spendable: Money;
  returnsHeld: Money;
  milestoneBudget: Money;
  /** v0.3: the latest wind-down record, if any. */
  windDown: { id: Hex; state: "Voting" | "Approved" | "Rejected" } | null;
  agentWalletBalance: Money;
  payments: Payment[];
  guestDesk?: { maxUsd: string } | null;
}

export interface TypedVote {
  domain: { name: string; version: string; chainId: number; verifyingContract: Address };
  types: { Vote: readonly { name: string; type: string }[] };
  primaryType: "Vote";
  message: { invoiceId: Hex; payee: Address; amount: string; purposeHash: Hex };
}

/** v0.3: template for a delegate's vote; the client adds message.backer and message.support. */
export interface TypedDelegateVote {
  domain: TypedVote["domain"];
  types: { DelegateVote: readonly { name: string; type: string }[] };
  primaryType: "DelegateVote";
  message: { invoiceId: Hex; payee: Address; amount: string; purposeHash: Hex };
}

export interface Proposal {
  kind: ProposalKind;
  invoiceId: Hex;
  payee: Address;
  amount: Money;
  purpose: string;
  purposeHash: Hex;
  deadline: string;
  yes: Money;
  no: Money;
  totalContributed: Money;
  voted: boolean | null;
  typedData: TypedVote;
  delegateTypedData: TypedDelegateVote;
  notes?: VoteNote[];
}

export interface Backer {
  address: Address;
  contribution: Money;
  tokenBalance: Money;
  allowance: string;
  isFounder: boolean;
  /** v0.3 */
  delegate: Address | null;
  claimableReturns: Money;
  exitable: Money;
  exited: Money;
}

export interface VoteResult {
  signer: Address;
  txHash: Hex;
  state: string;
  yes: Money;
  no: Money;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  const body = (await res.json().catch(() => undefined)) as { error?: string } | undefined;
  if (!res.ok) throw new ApiError(res.status, body?.error ?? `request failed (${res.status})`);
  // A 200 that is not JSON (a proxy or the page fallback) must not become an empty object.
  if (body === undefined) throw new ApiError(res.status, `the answer from ${path} is not JSON`);
  return body as T;
}

export const getTreasury = () => call<Treasury>("/treasury");
export const getProposals = (voter?: Address) => call<Proposal[]>(voter ? `/proposals?voter=${voter}` : "/proposals");
export const getBacker = (address: Address) => call<Backer>(`/backers/${address}`);
export const postVote = (id: Hex, support: boolean, signature: Hex) =>
  call<VoteResult>(`/proposals/${id}/vote`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ support, signature }),
  });

export interface GuestInvoice {
  code: string;
  amount: string;
  purpose: string;
  payee?: string;
}
export const postGuestInvoice = (body: GuestInvoice) =>
  call<{ invoiceId: Hex; status: string }>("/guest/invoices", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/** GET /invoices/:id: one invoice with its on-chain records and votes (the payment record). */
export interface InvoiceRecord extends Payment {
  record: {
    state: string;
    requestTxHash: string | null;
    releaseTxHash: string | null;
    paymentTxHash: string | null;
    settleTxHash: string | null;
    returnTxHash: string | null;
    attributionVerified: boolean | null;
    releasedAmount: Money;
    yes: Money;
    no: Money;
    totalContributed: Money;
  };
  votes: (VoteNote & { weight: Money })[];
}
export const getInvoice = (id: string) => call<InvoiceRecord>(`/invoices/${id}`);

export interface Status {
  version: string;
  hspMode: string;
  chainId: number;
  chainHead: { number: number; ageSeconds: number };
  loop: { lastRunAt: string | null; failing: string[] };
  invoices: { open: number; stuck: number };
}
export const getStatus = () => call<Status>("/status");
