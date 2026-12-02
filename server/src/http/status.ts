import type { Invoice } from "../db/schema";

/** SPEC.md:127 statuses, plus pending, stuck and failed. */
export function publicStatus(row: Invoice): string {
  switch (row.contractState) {
    case "pending":
    case "voting":
    case "rejected":
    case "paid":
    case "failed":
      return row.contractState;
    default:
      if (row.payerStep === "stuck") return "stuck";
      if (row.payerStep === "ordered" || row.payerStep === "released" || row.payerStep === "signed" || row.payerStep === "submitted") return "paying";
      return "approved";
  }
}

/** Purpose text is returned as a plain JSON string, never interpreted. */
export function publicView(row: Invoice) {
  return {
    invoiceId: row.id,
    status: publicStatus(row),
    payee: row.payee,
    amountUsd: row.amountUsd,
    purpose: row.purpose,
    deadline: row.deadline?.toISOString() ?? null,
    paymentTxHash: row.paymentTxHash,
    attributionVerified: row.attributionVerified ?? null,
    statusReason: row.statusReason,
    createdAt: row.createdAt.toISOString(),
  };
}
