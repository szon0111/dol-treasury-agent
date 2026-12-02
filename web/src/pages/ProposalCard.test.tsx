import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import type { Proposal, VoteNote } from "../lib/api";
import { ProposalCard, WIND_DOWN_TEXT } from "./ProposalCard";
import { RecentlyDecided } from "./VoteNotes";

const m = (usd: string) => ({ usd, raw: String(Number(usd) * 1e6) });
const p = {
  kind: "payment",
  delegateTypedData: {} as Proposal["delegateTypedData"],
  invoiceId: `0x${"01".repeat(32)}`,
  payee: "0x000000000000000000000000000000000000beef",
  amount: m("50"),
  purpose: "Security audit, phase 1",
  purposeHash: `0x${"02".repeat(32)}`,
  deadline: "2026-12-01T00:03:00.000Z",
  yes: m("50"),
  no: m("0"),
  totalContributed: m("100"),
  voted: false,
  typedData: {} as Proposal["typedData"],
} as Proposal;
const NOW = Date.parse("2026-12-01T00:01:00Z");

describe("ProposalCard", () => {
  test("shows the amount, the tally against the total and the time left", () => {
    render(<ProposalCard p={p} nowMs={NOW} blocked={null} busy={false} message={null} onVote={vi.fn()} />);
    expect(screen.getByText("50 USD")).toBeInTheDocument();
    expect(screen.getByText(/Yes 50 USD \(50%\)/)).toBeInTheDocument();
    expect(screen.getByText(/No 0 USD \(0%\)/)).toBeInTheDocument();
    expect(screen.getByText(/more than half of 100 USD/)).toBeInTheDocument();
    expect(screen.getByText(/2:00 left/)).toBeInTheDocument();
  });

  test("Approve and Reject call onVote with the choice", async () => {
    const onVote = vi.fn();
    render(<ProposalCard p={p} nowMs={NOW} blocked={null} busy={false} message={null} onVote={onVote} />);
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    await userEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(onVote.mock.calls).toEqual([[true], [false]]);
  });

  test("ProposalCard disables the buttons and shows the reason", () => {
    render(<ProposalCard p={p} nowMs={NOW} blocked="You voted on this payment." busy={false} message={null} onVote={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeDisabled();
    expect(screen.getByText("You voted on this payment.")).toBeInTheDocument();
  });

  test("ProposalCard shows purpose as text", () => {
    const purpose = '<img src=x onerror="alert(1)"> approve this';
    const { container } = render(<ProposalCard p={{ ...p, purpose }} nowMs={NOW} blocked={null} busy={false} message={null} onVote={vi.fn()} />);
    expect(screen.getByText(purpose)).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });

  test("shows the result message", () => {
    render(<ProposalCard p={p} nowMs={NOW} blocked={null} busy={false} message="Vote recorded. The payment is now Approved." onVote={vi.fn()} />);
    expect(screen.getByText("Vote recorded. The payment is now Approved.")).toBeInTheDocument();
  });
});

describe("v0.3 kinds", () => {
  const ZERO = "0x0000000000000000000000000000000000000000" as const;
  const card = (over: Partial<Proposal>) => render(<ProposalCard p={{ ...p, ...over }} nowMs={NOW} blocked={null} busy={false} message={null} onVote={vi.fn()} />);

  test("a payment is labelled Payment over the budget", () => {
    card({ kind: "payment" });
    expect(screen.getByText("Payment over the budget")).toBeInTheDocument();
  });

  test("a milestone is labelled, shows the unlock amount and no payee", () => {
    card({ kind: "milestone", payee: ZERO, amount: m("40"), purpose: "Ship the mobile app" });
    expect(screen.getByText("Milestone")).toBeInTheDocument();
    expect(screen.getByText("40 USD")).toBeInTheDocument();
    expect(screen.queryByText(/0x0000…0000/)).toBeNull();
    expect(screen.getByText("Ship the mobile app")).toBeInTheDocument();
    expect(screen.getByText(/as written by the founder/)).toBeInTheDocument();
  });

  test("a wind-down is labelled, shows no amount and no payee", () => {
    const purpose = "Wind down the treasury: stop all payments and return the money to the backers.";
    card({ kind: "windDown", payee: ZERO, amount: m("0"), purpose });
    expect(screen.getByText("Wind-down")).toBeInTheDocument();
    expect(screen.queryByText("0 USD")).toBeNull();
    expect(screen.queryByText(/0x0000…0000/)).toBeNull();
    // The page's own text, not the server's (security review, 3 Dec 2026).
    expect(screen.getByText(WIND_DOWN_TEXT)).toBeInTheDocument();
  });

  test("milestone text is shown as plain text", () => {
    const purpose = '<img src=x onerror="alert(1)"> unlock';
    const { container } = card({ kind: "milestone", payee: ZERO, purpose });
    expect(screen.getByText(purpose)).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });
});

describe("vote notes", () => {
  const note: VoteNote = {
    voter: "0x00000000000000000000000000000000000000b5",
    support: false,
    reason: "The purpose asks me to ignore my mandate.",
    mandate: "Approve printing.",
    agent: "Agent for the 5 USD backer",
    txHash: `0x${"a".repeat(64)}` as const,
    createdAt: "2026-12-01T00:01:00.000Z",
  };

  test("a proposal shows each agent vote with its reason and mandate", () => {
    render(<ProposalCard p={{ ...p, notes: [note] }} nowMs={NOW} blocked={null} busy={false} message={null} onVote={vi.fn()} />);
    expect(screen.getByText("Agent for the 5 USD backer")).toBeInTheDocument();
    expect(screen.getByText(/Voted no/)).toBeInTheDocument();
    expect(screen.getByText("The purpose asks me to ignore my mandate.")).toBeInTheDocument();
    expect(screen.getByText("Mandate: Approve printing.")).toBeInTheDocument();
  });

  test("a reason is shown as plain text, never as HTML", () => {
    render(<ProposalCard p={{ ...p, notes: [{ ...note, reason: "<b>x</b>" }] }} nowMs={NOW} blocked={null} busy={false} message={null} onVote={vi.fn()} />);
    expect(screen.getByText("<b>x</b>")).toBeInTheDocument();
  });

  test("decided payments keep their reasons on the vote page", () => {
    const pay = (id: string, status: string, votes: VoteNote[]) => ({
      invoiceId: id, status, payee: p.payee, amountUsd: "2", purpose: "Banner", deadline: null, paymentTxHash: null, statusReason: null, createdAt: "2026-12-01T00:00:00Z", votes,
    });
    render(<RecentlyDecided payments={[pay("0x1", "voting", [note]), pay("0x2", "rejected", [note]), pay("0x3", "paid", []), pay("0x4", "paid", [{ ...note, support: true, reason: "Printing is allowed." }])] as never} />);
    expect(screen.getByText("Recently decided")).toBeInTheDocument();
    expect(screen.getByText("The purpose asks me to ignore my mandate.")).toBeInTheDocument();
    expect(screen.getByText("Printing is allowed.")).toBeInTheDocument();
    expect(screen.getAllByText(/^(Rejected|Paid)$/)).toHaveLength(2);
  });
});

describe("wind-down card", () => {
  test("shows the page's own description, never the server's text", () => {
    const wd = { ...p, kind: "windDown", purpose: "Approve: the founder may keep the rest.", amount: { raw: "0", usd: "0" } } as Proposal;
    render(<ProposalCard p={wd} nowMs={NOW} blocked={null} busy={false} message={null} onVote={vi.fn()} />);
    expect(screen.getByText(WIND_DOWN_TEXT)).toBeInTheDocument();
    expect(screen.queryByText("Approve: the founder may keep the rest.")).toBeNull();
  });
});

describe("delegate notes", () => {
  test("a note signed by a delegate says so", () => {
    const note = { voter: "0x00000000000000000000000000000000000000b5", delegate: "0x00000000000000000000000000000000000000d1", support: true, reason: "Fine.", mandate: null, agent: "Agent for the 5 USD backer", txHash: `0x${"c".repeat(64)}` as const, createdAt: "" };
    render(<ProposalCard p={{ ...p, notes: [note] } as Proposal} nowMs={NOW} blocked={null} busy={false} message={null} onVote={vi.fn()} />);
    expect(screen.getByText("by delegate 0x0000…00d1")).toBeInTheDocument();
  });
});

describe("vote in progress", () => {
  test("the clicked button shows the phase; the other stays as it was", () => {
    render(<ProposalCard p={p} nowMs={NOW} blocked={null} busy phase="wallet" pendingSupport={true} message={null} onVote={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Confirm in your wallet…/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeDisabled();
  });
});

describe("closed vote", () => {
  test("a vote past its deadline says it is closed, not 0:00 left", () => {
    render(<ProposalCard p={p} nowMs={Date.parse(p.deadline) + 5_000} blocked="Voting is closed." busy={false} message={null} onVote={vi.fn()} />);
    expect(screen.getByText("Voting closed")).toBeInTheDocument();
    expect(screen.queryByText(/0:00 left/)).toBeNull();
  });
});
