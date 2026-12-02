import { expect, test } from "bun:test";
import type { Invoice } from "../src/db/schema";
import { publicView } from "../src/http/status";

test("the public view carries HSP's own attribution result, and nothing when there is none", () => {
  const row = { id: "0x01", contractState: "paid", payerStep: "settled", payee: "0xaa", amountUsd: "0.5", purpose: "p", deadline: null, paymentTxHash: "0xbb", statusReason: null, createdAt: new Date(0) } as unknown as Invoice;
  expect(publicView({ ...row, attributionVerified: true }).attributionVerified).toBe(true);
  expect(publicView({ ...row, attributionVerified: null }).attributionVerified).toBeNull();
});
