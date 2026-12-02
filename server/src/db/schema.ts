import { boolean, integer, jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** Gap C4. The chain decides each state; this row holds the HSP progress. */
export const invoices = pgTable("invoices", {
  id: text("id").primaryKey(),
  vendorKeyId: text("vendor_key_id").notNull(),
  payee: text("payee").notNull(),
  amountUsd: text("amount_usd").notNull(),
  amountRaw: text("amount_raw").notNull(),
  purpose: text("purpose").notNull(),
  purposeHash: text("purpose_hash").notNull(),
  contractState: text("contract_state").notNull(),
  deadline: ts("deadline"),
  requestTxHash: text("request_tx_hash"),
  flowId: text("flow_id"),
  paymentRequestId: text("payment_request_id"),
  hspStatus: text("hsp_status"),
  payerStep: text("payer_step"),
  tokenTotalRaw: text("token_total_raw"),
  quoteExpiresAt: ts("quote_expires_at"),
  signatureValidBefore: ts("signature_valid_before"),
  prepareJson: jsonb("prepare_json"),
  paymentMandateJson: text("payment_mandate_json"),
  releaseTxHash: text("release_tx_hash"),
  paymentTxHash: text("payment_tx_hash"),
  settleTxHash: text("settle_tx_hash"),
  returnTxHash: text("return_tx_hash"),
  attributionVerified: boolean("attribution_verified"),
  statusReason: text("status_reason"),
  renewals: integer("renewals").notNull().default(0),
  settleAttempts: integer("settle_attempts").notNull().default(0),
  signedAt: ts("signed_at"),
  submittedAt: ts("submitted_at"),
  lastPolledAt: ts("last_polled_at"),
  lockedBy: text("locked_by"),
  lockedAt: ts("locked_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const hspEvents = pgTable("hsp_events", {
  id: serial("id").primaryKey(),
  invoiceId: text("invoice_id"),
  tool: text("tool").notNull(),
  request: jsonb("request"),
  response: jsonb("response"),
  gatewayCode: text("gateway_code"),
  error: text("error"),
  at: ts("at").notNull().defaultNow(),
});

export type Invoice = typeof invoices.$inferSelect;
export type InvoicePatch = Partial<typeof invoices.$inferInsert>;
export type PayerStep = "ordered" | "released" | "signed" | "submitted" | "settled" | "returned" | "stuck";
export type ContractState = "pending" | "voting" | "approved" | "rejected" | "released" | "paid" | "failed";

/** Plan 5: the reason and mandate sent with a relayed vote. Stored only after voteBySig succeeds. */
export const voteNotes = pgTable("vote_notes", {
  id: serial("id").primaryKey(),
  invoiceId: text("invoice_id").notNull(),
  voter: text("voter").notNull(),
  support: boolean("support").notNull(),
  reason: text("reason"),
  mandate: text("mandate"),
  agent: text("agent"),
  /** v0.3: the delegate that cast this vote for `voter` (the backer); null for a direct vote. */
  delegate: text("delegate"),
  txHash: text("tx_hash").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});
export type VoteNoteRow = typeof voteNotes.$inferSelect;
