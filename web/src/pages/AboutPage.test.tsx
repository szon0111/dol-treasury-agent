import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import type { InvoiceRecord, Treasury } from "../lib/api";
import { AboutView } from "./AboutPage";

const m = (usd: string) => ({ usd, raw: String(Number(usd) * 1e6) });
const t = {
  hspMode: "live", banner: null, chainId: 11155111, treasury: "0x76305ea38D7527F631F0eC42A2c96f6834876D90", token: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
  decimals: 6, founder: "0x04483A4B9144c17985c52a27091ec3e07172c33c", canMint: false, phase: "Operating", closedAt: null, noticePeriod: 60,
  monthlyBudget: m("2"), budgetLeft: m("1.5"), spentThisPeriod: m("0.5"), totalContributed: m("10"), treasuryBalance: m("9.499849"), agentWalletBalance: m("0"), payments: [],
} as unknown as Treasury;
const h = (c: string) => `0x${c.repeat(64)}`;
const paid = {
  invoiceId: h("1"), status: "paid", payee: "0x0dF5640d1a324d1821100B82625CcE651Df205B0", amountUsd: "0.5", purpose: "Seoul Print Co. agent: 50 flyers", deadline: null,
  paymentTxHash: h("c"), statusReason: null, createdAt: "", record: { state: "Paid", requestTxHash: h("a"), releaseTxHash: h("b"), paymentTxHash: h("c"), settleTxHash: h("d"), returnTxHash: null, attributionVerified: true, releasedAmount: m("0.500151"), yes: m("0"), no: m("0"), totalContributed: m("10") }, votes: [],
} as unknown as InvoiceRecord;

describe("AboutView", () => {
  const view = (o: Partial<Parameters<typeof AboutView>[0]> = {}) => render(<AboutView t={t} latestPaid={paid} latestNote={null} {...o} />);

  test("leads with a short headline and the three links", () => {
    view();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("An agent that spends other people's money. It cannot spend more than they allow.");
    for (const name of ["Open the treasury", "See the votes", "Read the code"]) expect(screen.getByRole("link", { name })).toBeInTheDocument();
  });

  test("states the rule as rows, with the live budget", () => {
    view();
    expect(screen.getByText("Up to 2 USD a month")).toBeInTheDocument();
    expect(screen.getByText("Paid at once")).toBeInTheDocument();
    expect(screen.getByText("Above the budget")).toBeInTheDocument();
    expect(screen.getByText("Paid only if more than half of the deposits approve")).toBeInTheDocument();
    expect(screen.getByText("Rejected; nothing moves")).toBeInTheDocument();
    expect(screen.getByText(/Backers deposited 10 USD\. Nobody can change the budget or the weights after the start\./)).toBeInTheDocument();
  });

  test("shows the newest payment as steps, each with its explorer link", () => {
    view();
    for (const [name, c] of [["Request", "a"], ["Release", "b"], ["HSP payment", "c"], ["Settlement", "d"]] as const) {
      expect(screen.getByText(name)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: new RegExp(`0x${c}{4}`) })).toHaveAttribute("href", `https://sepolia.etherscan.io/tx/${h(c)}`);
    }
    expect(screen.getByRole("link", { name: "Open the full record" })).toHaveAttribute("href", `/payments/${h("1")}`);
  });

  test("counts the payments so far", () => {
    const pay = (status: string) => ({ ...paid, status, votes: [] });
    view({ t: { ...t, payments: [pay("paid"), pay("paid"), pay("rejected"), pay("voting")] } as never });
    const strip = screen.getByRole("list", { name: "So far" });
    expect(strip).toHaveTextContent("2paid");
    expect(strip).toHaveTextContent("1rejected");
    expect(strip).toHaveTextContent("1waiting for a vote");
  });

  test("says who votes and where it runs, as rows", () => {
    view({ latestPaid: null });
    expect(screen.getByText("No payment yet.")).toBeInTheDocument();
    expect(screen.getByText("A backer's agent")).toBeInTheDocument();
    expect(screen.getByText("Ethereum Sepolia")).toBeInTheDocument();
    expect(screen.getByText(/Not yet on HashKey Chain/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "verified on Etherscan" })).toHaveAttribute("href", "https://sepolia.etherscan.io/address/0x76305ea38D7527F631F0eC42A2c96f6834876D90#code");
  });

  test("names what is new in v0.3 and what it does not do yet", () => {
    view();
    for (const k of ["Delegation", "Wind-down", "Returns", "Milestones"]) expect(screen.getByText(k)).toBeInTheDocument();
    expect(screen.getByText("Inside the budget, the agent chooses the payee.")).toBeInTheDocument();
    expect(screen.queryByText(/Backers cannot withdraw after the start/)).toBeNull();
  });
  test("claims HSP's attribution only when HSP returned it", () => {
    const { unmount } = view();
    expect(screen.getByText("HSP pays the vendor, attribution verified.")).toBeInTheDocument();
    unmount();
    view({ latestPaid: { ...paid, record: { ...paid.record, attributionVerified: null } } as never });
    expect(screen.getByText("HSP pays the vendor.")).toBeInTheDocument();
    expect(screen.queryByText(/attribution verified/)).toBeNull();
  });
});
