import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getAddress } from "viem";
import { describe, expect, test, vi } from "vitest";
import type { Backer, Treasury } from "../lib/api";
import { TreasuryView, type TreasuryActions } from "./TreasuryView";

const m = (usd: string, raw = String(Number(usd) * 1e6)) => ({ usd, raw });
const base: Treasury = {
  hspMode: "standin",
  banner: "HSP stand-in: no real payment",
  chainId: 133,
  treasury: "0x04bbA5D893383F899F29b946Db2A34c7Ea8D2e7f",
  token: "0x76305ea38D7527F631F0eC42A2c96f6834876D90",
  decimals: 6,
  founder: "0x04483A4B9144c17985c52a27091ec3e07172c33c",
  canMint: true,
  phase: "Funding",
  closedAt: null,
  noticePeriod: 60,
  monthlyBudget: m("20"),
  budgetLeft: m("15"),
  spentThisPeriod: m("5"),
  totalContributed: m("100"),
  treasuryBalance: m("95"),
  spendable: m("95"),
  returnsHeld: m("0", "0"),
  milestoneBudget: m("0", "0"),
  windDown: null,
  agentWalletBalance: m("0"),
  payments: [],
};
const backer: Backer = {
  address: "0x0000000000000000000000000000000000000b30",
  contribution: m("30"),
  tokenBalance: m("70"),
  allowance: "0",
  isFounder: false,
  delegate: null,
  claimableReturns: m("0", "0"),
  exitable: m("0", "0"),
  exited: m("0", "0"),
};
const founder: Backer = { ...backer, address: base.founder, contribution: m("0", "0"), isFounder: true };
const actions = (): TreasuryActions => ({
  mint: vi.fn(),
  deposit: vi.fn(),
  withdraw: vi.fn(),
  closeFunding: vi.fn(),
  start: vi.fn(),
  setDelegate: vi.fn(),
  revokeDelegate: vi.fn(),
  claimReturns: vi.fn(),
  proposeWindDown: vi.fn(),
  exit: vi.fn(),
  payReturns: vi.fn(),
  proposeMilestone: vi.fn(),
});
const NOW = Date.parse("2026-12-01T00:00:30Z");

function view(over: Partial<Parameters<typeof TreasuryView>[0]> = {}) {
  const a = actions();
  render(<TreasuryView t={base} me={backer} nowMs={NOW} busy={null} error={null} actions={a} chainWarning={null} {...over} />);
  return a;
}

describe("TreasuryView", () => {
  test("shows the stand-in banner and the budget", () => {
    view();
    expect(screen.getByText("HSP stand-in: no real payment")).toBeInTheDocument();
    expect(screen.getByText("15 USD")).toBeInTheDocument();
    expect(screen.getByText(/of 20 USD this period/)).toBeInTheDocument();
  });

  test("Withdraw only before start", () => {
    const { unmount } = render(<TreasuryView t={base} me={backer} nowMs={NOW} busy={null} error={null} actions={actions()} chainWarning={null} />);
    expect(screen.getByRole("button", { name: "Withdraw 30 USD" })).toBeInTheDocument();
    unmount();
    render(<TreasuryView t={{ ...base, phase: "Operating" }} me={backer} nowMs={NOW} busy={null} error={null} actions={actions()} chainWarning={null} />);
    expect(screen.queryByRole("button", { name: /Withdraw/ })).toBeNull();
    expect(screen.getByText(/cannot withdraw after the start/)).toBeInTheDocument();
  });

  test("no Withdraw for a wallet with no deposit", () => {
    view({ me: { ...backer, contribution: m("0", "0") } });
    expect(screen.queryByRole("button", { name: /Withdraw/ })).toBeNull();
  });

  test("a valid deposit calls deposit with raw units", async () => {
    const a = view();
    await userEvent.type(screen.getByLabelText("Amount in USD"), "12.5");
    await userEvent.click(screen.getByRole("button", { name: "Deposit" }));
    expect(a.deposit).toHaveBeenCalledWith(12_500_000n);
  });

  test("an invalid deposit amount shows a message and sends nothing", async () => {
    const a = view();
    await userEvent.type(screen.getByLabelText("Amount in USD"), "1e3");
    await userEvent.click(screen.getByRole("button", { name: "Deposit" }));
    expect(a.deposit).not.toHaveBeenCalled();
    expect(screen.getByText(/Enter an amount such as 5 or 5.25/)).toBeInTheDocument();
  });

  test("the founder closes funding", async () => {
    const a = view({ me: founder });
    await userEvent.click(screen.getByRole("button", { name: "Close funding" }));
    expect(a.closeFunding).toHaveBeenCalled();
  });

  test("Start waits for the notice period", async () => {
    const closing = { ...base, phase: "Closing" as const, closedAt: "2026-12-01T00:00:00.000Z" };
    const { unmount } = render(<TreasuryView t={closing} me={founder} nowMs={NOW} busy={null} error={null} actions={actions()} chainWarning={null} />);
    expect(screen.getByRole("button", { name: /Start operations in 0:35/ })).toBeDisabled();
    unmount();
    const a = actions();
    render(<TreasuryView t={closing} me={founder} nowMs={Date.parse("2026-12-01T00:01:05Z")} busy={null} error={null} actions={a} chainWarning={null} />);
    await userEvent.click(screen.getByRole("button", { name: "Start operations" }));
    expect(a.start).toHaveBeenCalled();
  });

  test("Start stays off while nobody has deposited", () => {
    const empty = { ...base, phase: "Closing" as const, closedAt: "2026-12-01T00:00:00.000Z", totalContributed: m("0", "0") };
    render(<TreasuryView t={empty} me={founder} nowMs={Date.parse("2026-12-01T00:01:05Z")} busy={null} error={null} actions={actions()} chainWarning={null} />);
    expect(screen.getByRole("button", { name: "Start operations" })).toBeDisabled();
    expect(screen.getByText(/Nobody has deposited/)).toBeInTheDocument();
  });

  test("the amount field clears after a deposit goes through", async () => {
    const a = actions();
    a.deposit = vi.fn(async () => true);
    render(<TreasuryView t={base} me={backer} nowMs={NOW} busy={null} error={null} actions={a} chainWarning={null} />);
    await userEvent.type(screen.getByLabelText("Amount in USD"), "12.5");
    await userEvent.click(screen.getByRole("button", { name: "Deposit" }));
    expect(screen.getByLabelText("Amount in USD")).toHaveValue("");
  });

  test("purpose text is shown as text", () => {
    const purpose = '<img src=x onerror="alert(1)"> pay me';
    const { container } = render(
      <TreasuryView
        t={{ ...base, payments: [{ invoiceId: `0x${"01".repeat(32)}`, status: "paid", payee: backer.address, amountUsd: "5", purpose, deadline: null, paymentTxHash: `0x${"aa".repeat(32)}`, statusReason: null, createdAt: "2026-12-01T00:00:00.000Z" }] }}
        me={null}
        nowMs={NOW}
        busy={null}
        error={null}
        actions={null}
        chainWarning={null}
      />,
    );
    expect(screen.getByText(purpose)).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });

  test("without a wallet it asks to connect and shows no actions", () => {
    view({ me: null, actions: null });
    expect(screen.getByText(/Connect a wallet to deposit/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Deposit" })).toBeNull();
  });

  test("a chain warning and a transaction error are shown", () => {
    view({ chainWarning: "Switch your wallet to chain 133.", error: "User rejected the request." });
    expect(screen.getByText("Switch your wallet to chain 133.")).toBeInTheDocument();
    expect(screen.getByText("User rejected the request.")).toBeInTheDocument();
  });
});

describe("v0.3 ledger", () => {
  const t: Treasury = { ...base, phase: "Operating", treasuryBalance: m("97"), spendable: m("92"), returnsHeld: m("5"), milestoneBudget: m("40") };

  test("the headline Treasury balance is spendable, not the token balance", () => {
    render(<TreasuryView t={t} me={null} nowMs={NOW} busy={null} error={null} actions={null} chainWarning={null} />);
    expect(screen.getByText("Treasury balance").nextElementSibling).toHaveTextContent("92 USD");
    expect(screen.queryByText("97 USD")).toBeNull();
  });

  test("the figures add Returns held and Milestone budget", () => {
    render(<TreasuryView t={t} me={null} nowMs={NOW} busy={null} error={null} actions={null} chainWarning={null} />);
    expect(screen.getByText("Returns held").nextElementSibling).toHaveTextContent("5 USD");
    expect(screen.getByText("Milestone budget").nextElementSibling).toHaveTextContent("40 USD");
  });

  test("WoundDown shows its notice", () => {
    render(<TreasuryView t={{ ...t, phase: "WoundDown" }} me={null} nowMs={NOW} busy={null} error={null} actions={null} chainWarning={null} />);
    expect(screen.getByText("Wound down: no new payments. Each backer can withdraw their share.")).toBeInTheDocument();
  });

  test("no WoundDown notice while operating", () => {
    render(<TreasuryView t={t} me={null} nowMs={NOW} busy={null} error={null} actions={null} chainWarning={null} />);
    expect(screen.queryByText(/Wound down: no new payments/)).toBeNull();
  });
});

describe("v0.3 position actions", () => {
  const op: Treasury = { ...base, phase: "Operating" };
  const DELEGATE = "0x00000000000000000000000000000000000000d1";

  test("Delegate my vote sends the address", async () => {
    const a = view({ t: op });
    await userEvent.type(screen.getByLabelText("Delegate address"), DELEGATE);
    await userEvent.click(screen.getByRole("button", { name: "Delegate my vote" }));
    expect(a.setDelegate).toHaveBeenCalledWith(getAddress(DELEGATE));
  });

  test("Delegate my vote refuses a bad address, the zero address and the backer's own", async () => {
    const a = view({ t: op });
    const field = screen.getByLabelText("Delegate address");
    for (const bad of ["0x1234", "0x0000000000000000000000000000000000000000", backer.address]) {
      await userEvent.clear(field);
      await userEvent.type(field, bad);
      await userEvent.click(screen.getByRole("button", { name: "Delegate my vote" }));
    }
    expect(a.setDelegate).not.toHaveBeenCalled();
    expect(screen.getByText(/Enter another wallet's address/)).toBeInTheDocument();
  });

  test("a set delegate is shown and Revoke delegate revokes it", async () => {
    const a = view({ t: op, me: { ...backer, delegate: DELEGATE } });
    expect(screen.getByText(/0x0000…00d1/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Revoke delegate" }));
    expect(a.revokeDelegate).toHaveBeenCalled();
  });

  test("no Revoke delegate without a delegate, and no delegation without a deposit", () => {
    const { unmount } = render(<TreasuryView t={op} me={backer} nowMs={NOW} busy={null} error={null} actions={actions()} chainWarning={null} />);
    expect(screen.queryByRole("button", { name: "Revoke delegate" })).toBeNull();
    unmount();
    view({ t: op, me: { ...backer, contribution: m("0", "0") } });
    expect(screen.queryByRole("button", { name: "Delegate my vote" })).toBeNull();
  });

  test("Claim returns shows the claimable amount and claims", async () => {
    const a = view({ t: op, me: { ...backer, claimableReturns: m("1.5") } });
    expect(screen.getByText("Claimable returns").nextElementSibling).toHaveTextContent("1.5 USD");
    await userEvent.click(screen.getByRole("button", { name: "Claim returns" }));
    expect(a.claimReturns).toHaveBeenCalled();
  });

  test("Claim returns is off when nothing is claimable", () => {
    view({ t: op });
    expect(screen.getByRole("button", { name: "Claim returns" })).toBeDisabled();
  });

  test("Propose wind-down proposes", async () => {
    const a = view({ t: op });
    await userEvent.click(screen.getByRole("button", { name: "Propose wind-down" }));
    expect(a.proposeWindDown).toHaveBeenCalled();
  });

  test("Propose wind-down is off while a wind-down vote is open", () => {
    view({ t: { ...op, windDown: { id: `0x${"aa".repeat(32)}`, state: "Voting" } } });
    expect(screen.getByRole("button", { name: "Propose wind-down" })).toBeDisabled();
    expect(screen.getByText(/A wind-down vote is open/)).toBeInTheDocument();
  });

  test("Withdraw my share appears only in WoundDown, with the share", async () => {
    const { unmount } = render(<TreasuryView t={op} me={backer} nowMs={NOW} busy={null} error={null} actions={actions()} chainWarning={null} />);
    expect(screen.queryByRole("button", { name: "Withdraw my share" })).toBeNull();
    unmount();
    const a = view({ t: { ...op, phase: "WoundDown" }, me: { ...backer, exitable: m("27.6") } });
    expect(screen.getByText("Your share").nextElementSibling).toHaveTextContent("27.6 USD");
    expect(screen.queryByRole("button", { name: /Withdraw 30 USD/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Propose wind-down" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Withdraw my share" }));
    expect(a.exit).toHaveBeenCalled();
  });

  test("Withdraw my share is off once the share is taken", () => {
    view({ t: { ...op, phase: "WoundDown" }, me: { ...backer, exited: m("27.6") } });
    expect(screen.getByRole("button", { name: "Withdraw my share" })).toBeDisabled();
  });

  test("Pay returns is open to any connected wallet and sends raw units", async () => {
    const a = view({ t: op, me: { ...backer, contribution: m("0", "0") } });
    await userEvent.type(screen.getByLabelText("Returns in USD"), "2.25");
    await userEvent.click(screen.getByRole("button", { name: "Pay returns" }));
    expect(a.payReturns).toHaveBeenCalledWith(2_250_000n);
  });

  test("Pay returns is not offered before the start", () => {
    view();
    expect(screen.queryByRole("button", { name: "Pay returns" })).toBeNull();
  });

  test("the founder proposes a milestone with an amount and a text", async () => {
    const a = view({ t: op, me: founder });
    await userEvent.type(screen.getByLabelText("Milestone amount in USD"), "40");
    await userEvent.type(screen.getByLabelText("Milestone text"), "Ship the mobile app");
    await userEvent.click(screen.getByRole("button", { name: "Propose milestone" }));
    expect(a.proposeMilestone).toHaveBeenCalledWith(40_000_000n, "Ship the mobile app");
  });

  test("a milestone needs a text of at most 500 bytes", async () => {
    const a = view({ t: op, me: founder });
    await userEvent.type(screen.getByLabelText("Milestone amount in USD"), "40");
    await userEvent.click(screen.getByRole("button", { name: "Propose milestone" }));
    // 167 three-byte characters: 501 bytes.
    const field = screen.getByLabelText("Milestone text");
    await userEvent.click(field);
    await userEvent.paste("가".repeat(167));
    await userEvent.click(screen.getByRole("button", { name: "Propose milestone" }));
    expect(a.proposeMilestone).not.toHaveBeenCalled();
    expect(screen.getByText(/Write the milestone in 1 to 500 bytes/)).toBeInTheDocument();
  });

  test("only the founder sees Propose milestone", () => {
    view({ t: op });
    expect(screen.queryByRole("button", { name: "Propose milestone" })).toBeNull();
  });

  test("every new action waits while a transaction is busy", () => {
    view({ t: op, me: { ...founder, contribution: m("10"), claimableReturns: m("1") }, busy: "claim returns" });
    for (const name of ["Delegate my vote", "Propose wind-down", "Pay returns", "Propose milestone"])
      expect(screen.getByRole("button", { name })).toBeDisabled();
    // The busy action's own button shows what it waits for.
    expect(screen.getByRole("button", { name: /Confirm in your wallet…/ })).toBeDisabled();
  });
});

describe("payment proof", () => {
  const paid = { invoiceId: `0x${"01".repeat(32)}` as const, status: "paid", payee: backer.address, amountUsd: "0.5", purpose: "flyers", deadline: null, paymentTxHash: `0x${"aa".repeat(32)}`, statusReason: null, createdAt: "2026-12-01T00:00:00.000Z" };
  const view = (t: Treasury) =>
    render(<TreasuryView t={t} me={null} nowMs={NOW} busy={null} error={null} actions={null} chainWarning={null} />);

  test("a paid row links its hash to the explorer and shows the HSP pill in live mode", () => {
    view({ ...base, hspMode: "live", banner: null, chainId: 11155111, payments: [{ ...paid, attributionVerified: true }] });
    expect(screen.getByRole("link", { name: /0xaaaa/ })).toHaveAttribute("href", `https://sepolia.etherscan.io/tx/0x${"aa".repeat(32)}`);
    expect(screen.getByText("Paid through HSP")).toBeInTheDocument();
  });

  test("no HSP pill in stand-in mode or without attribution", () => {
    view({ ...base, chainId: 11155111, payments: [{ ...paid, attributionVerified: true }] });
    expect(screen.queryByText("Paid through HSP")).toBeNull();
  });
});

describe("waiting for the chain", () => {
  test("the busy action's button shows a spinner and what it waits for", () => {
    const { rerender } = render(<TreasuryView t={base} me={backer} nowMs={NOW} busy="deposit" phase="wallet" error={null} actions={actions()} chainWarning={null} />);
    expect(screen.getByRole("button", { name: /Confirm in your wallet…/ })).toBeDisabled();
    rerender(<TreasuryView t={base} me={backer} nowMs={NOW} busy="deposit" phase="chain" error={null} actions={actions()} chainWarning={null} />);
    expect(screen.getByRole("button", { name: /Waiting for the chain…/ })).toBeInTheDocument();
  });

  test("a payment that is paying shows a spinner in its status", () => {
    const paying = { invoiceId: `0x${"01".repeat(32)}` as const, status: "paying", payee: backer.address, amountUsd: "5", purpose: "flyers", deadline: null, paymentTxHash: null, statusReason: null, createdAt: "2026-12-01T00:00:00.000Z" };
    render(<TreasuryView t={{ ...base, payments: [paying] }} me={null} nowMs={NOW} busy={null} error={null} actions={null} chainWarning={null} />);
    expect(screen.getByRole("status", { name: "paying" })).toBeInTheDocument();
  });
});
