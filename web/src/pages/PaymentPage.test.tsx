import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import type { InvoiceRecord } from "../lib/api";
import { PaymentRecordView } from "./PaymentPage";

const m = (usd: string) => ({ usd, raw: String(Number(usd) * 1e6) });
const h = (c: string) => `0x${c.repeat(64)}`;
const base: InvoiceRecord = {
  invoiceId: `0x${"01".repeat(32)}`,
  status: "paid",
  payee: "0x0dF5640d1a324d1821100B82625CcE651Df205B0",
  amountUsd: "5",
  purpose: "Seoul Print Co. agent: banner and 200 flyers",
  deadline: null,
  paymentTxHash: h("c"),
  statusReason: null,
  createdAt: "2026-12-02T14:00:00.000Z",
  attributionVerified: true,
  record: {
    state: "Paid",
    requestTxHash: h("a"),
    releaseTxHash: h("b"),
    paymentTxHash: h("c"),
    settleTxHash: h("d"),
    returnTxHash: null,
    attributionVerified: true,
    releasedAmount: m("5.001"),
    yes: m("7"),
    no: m("3"),
    totalContributed: m("10"),
  },
  votes: [
    { voter: "0x00000000000000000000000000000000000000b3", support: false, reason: "5 USD is above my mandate's maximum of 3 USD.", mandate: "Engineering only.", agent: "Agent for the 3 USD backer", txHash: h("e") as `0x${string}`, createdAt: "", weight: m("3") },
    { voter: "0x336f74C87598ED872dB505f5AE9e2c437EFd186A", support: true, reason: null, mandate: null, agent: null, txHash: h("f") as `0x${string}`, createdAt: "", weight: m("2") },
  ],
};
const EXP = "https://sepolia.etherscan.io";

describe("PaymentRecordView", () => {
  test("a paid invoice shows its four records with explorer links and HSP's attribution", () => {
    render(<PaymentRecordView r={base} explorer={EXP} live />);
    for (const [name, c] of [["Request", "a"], ["Release", "b"], ["HSP payment", "c"], ["Settlement", "d"]] as const) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: new RegExp(`0x${c}{4}`) })).toHaveAttribute("href", `${EXP}/tx/${h(c)}`);
    }
    expect(screen.getByText("HSP verified the attribution.")).toBeInTheDocument();
    expect(screen.getByText("5.001 USD released")).toBeInTheDocument();
  });

  test("each vote shows its weight and reason; a wallet vote without a reason says so", () => {
    render(<PaymentRecordView r={base} explorer={EXP} live />);
    expect(screen.getByText("Agent for the 3 USD backer")).toBeInTheDocument();
    expect(screen.getByText("weight 3 USD")).toBeInTheDocument();
    expect(screen.getByText("5 USD is above my mandate's maximum of 3 USD.")).toBeInTheDocument();
    expect(screen.getByText("weight 2 USD")).toBeInTheDocument();
    expect(screen.getByText("Voted in a wallet. No reason given.")).toBeInTheDocument();
    expect(screen.getByText("Yes 7 USD · No 3 USD of 10 USD")).toBeInTheDocument();
  });

  test("steps that have not happened say so, and an in-budget invoice needs no vote", () => {
    const r = { ...base, status: "approved", record: { ...base.record, state: "Approved", releaseTxHash: null, paymentTxHash: null, settleTxHash: null, yes: m("0"), no: m("0") }, votes: [] };
    render(<PaymentRecordView r={r} explorer={EXP} live />);
    expect(screen.getByText("Inside the monthly budget: approved with no vote.")).toBeInTheDocument();
    expect(screen.getAllByText("Not yet.")).toHaveLength(3);
  });

  test("a rejected invoice releases nothing", () => {
    const r = { ...base, status: "rejected", record: { ...base.record, state: "Rejected", releaseTxHash: null, paymentTxHash: null, settleTxHash: null, releasedAmount: m("0"), yes: m("0"), no: m("8") } };
    render(<PaymentRecordView r={r} explorer={EXP} live />);
    expect(screen.getByText("Rejected. Nothing left the treasury.")).toBeInTheDocument();
  });
});

describe("waiting steps", () => {
  test("the next step of a payment in progress shows a spinner", () => {
    const r = { ...base, status: "paying", record: { ...base.record, state: "Released", paymentTxHash: null, settleTxHash: null } };
    render(<PaymentRecordView r={r} explorer={EXP} live />);
    expect(screen.getByRole("status", { name: "Waiting for HSP payment" })).toBeInTheDocument();
  });
});
