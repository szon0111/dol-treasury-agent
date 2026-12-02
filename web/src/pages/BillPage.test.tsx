import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import { BillForm } from "./BillPage";

describe("BillForm", () => {
  test("shows the allowed range and sends the invoice with the desk code", async () => {
    const send = vi.fn().mockResolvedValue({ invoiceId: `0x${"ab".repeat(32)}`, status: "voting" });
    render(<BillForm desk={{ maxUsd: "2" }} budgetLeft="1.5" code="judge-code-123" send={send} />);
    expect(screen.getByRole("heading", { name: "Bill this treasury" })).toBeInTheDocument();
    expect(screen.getByText("More than 1.5 USD and at most 2 USD. Every guest invoice goes to a backer vote.")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Amount (USD)"), "2");
    await userEvent.type(screen.getByLabelText("What is it for?"), "Banner for Demo Day");
    await userEvent.click(screen.getByRole("button", { name: "Send invoice" }));
    expect(send).toHaveBeenCalledWith({ code: "judge-code-123", amount: "2", purpose: "Banner for Demo Day" });
    expect(await screen.findByRole("link", { name: "Watch the vote" })).toHaveAttribute("href", "/vote");
  });

  test("an optional address is sent when given", async () => {
    const send = vi.fn().mockResolvedValue({ invoiceId: `0x${"ab".repeat(32)}`, status: "voting" });
    render(<BillForm desk={{ maxUsd: "2" }} budgetLeft="1.5" code="c0de-c0de" send={send} />);
    await userEvent.type(screen.getByLabelText("Your address (optional)"), "0x00000000000000000000000000000000000000aa");
    await userEvent.type(screen.getByLabelText("Amount (USD)"), "1.6");
    await userEvent.type(screen.getByLabelText("What is it for?"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Send invoice" }));
    expect(send).toHaveBeenCalledWith({ code: "c0de-c0de", amount: "1.6", purpose: "x", payee: "0x00000000000000000000000000000000000000aa" });
  });

  test("shows the server's refusal as plain text", async () => {
    const send = vi.fn().mockRejectedValue(new Error("a guest invoice is already open; wait until it is decided"));
    render(<BillForm desk={{ maxUsd: "2" }} budgetLeft="1.5" code="c0de-c0de" send={send} />);
    await userEvent.type(screen.getByLabelText("Amount (USD)"), "2");
    await userEvent.type(screen.getByLabelText("What is it for?"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Send invoice" }));
    expect(await screen.findByText("a guest invoice is already open; wait until it is decided")).toBeInTheDocument();
  });

  test("a closed desk or a missing code says so", () => {
    const { unmount } = render(<BillForm desk={null} budgetLeft="1.5" code="x" send={vi.fn()} />);
    expect(screen.getByText("The guest desk is closed.")).toBeInTheDocument();
    unmount();
    render(<BillForm desk={{ maxUsd: "2" }} budgetLeft="1.5" code={null} send={vi.fn()} />);
    expect(screen.getByText("Open this page from the QR code: the link carries the desk code.")).toBeInTheDocument();
  });
});

describe("sending", () => {
  test("the send button shows a spinner while the server writes the invoice on-chain", async () => {
    let resolve!: (v: { invoiceId: string; status: string }) => void;
    const send = vi.fn(() => new Promise<{ invoiceId: string; status: string }>((r) => (resolve = r)));
    render(<BillForm desk={{ maxUsd: "2" }} budgetLeft="1.5" code="c0de-c0de" send={send} />);
    await userEvent.type(screen.getByLabelText("Amount (USD)"), "2");
    await userEvent.type(screen.getByLabelText("What is it for?"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Send invoice" }));
    expect(screen.getByRole("button", { name: /Waiting for the chain…/ })).toBeDisabled();
    resolve({ invoiceId: `0x${"ab".repeat(32)}`, status: "voting" });
  });
});
