// The payment record (Fable feature 1): one invoice with its four on-chain records (request,
// release, HSP payment, settlement or return) and every relayed vote with its weight and reason.
// Only public fields: never the HSP log, the signed mandate JSON or the payer's lock.
import { formatUnits, getAddress, type Hex } from "viem";
import type { Invoice } from "../db/schema";
import { notesFor, type VoteNote } from "./notes";
import { publicView } from "./status";
import type { AppDeps } from "./vendor";

type Money = { raw: string; usd: string };

export interface InvoiceRecord extends ReturnType<typeof publicView> {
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

export async function invoiceRecord(d: AppDeps, row: Invoice): Promise<InvoiceRecord> {
  const money = (v: bigint): Money => ({ raw: v.toString(), usd: formatUnits(v, d.decimals) });
  const [p, total, notes] = await Promise.all([d.chain.getPayment(row.id as Hex), d.chain.totalContributed(), notesFor(d.db, row.id)]);
  const votes = await Promise.all(notes.map(async (n) => ({ ...n, weight: money(await d.chain.weightOf(getAddress(n.voter))) })));
  return {
    ...publicView(row),
    record: {
      state: p.state,
      requestTxHash: row.requestTxHash,
      releaseTxHash: row.releaseTxHash,
      paymentTxHash: row.paymentTxHash,
      settleTxHash: row.settleTxHash,
      returnTxHash: row.returnTxHash,
      attributionVerified: row.attributionVerified ?? null,
      releasedAmount: money(p.releasedAmount),
      yes: money(p.yes),
      no: money(p.no),
      totalContributed: money(total),
    },
    votes,
  };
}
