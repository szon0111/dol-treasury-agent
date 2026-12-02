import { render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

const state = vi.hoisted(() => ({ connectError: null as Error | null, switchError: null as Error | null, chainId: undefined as number | undefined, address: undefined as string | undefined }));

vi.mock("wagmi", () => ({
  useConnection: () => ({ address: state.address, chainId: state.chainId }),
  useConnectors: () => [{ id: "injected", name: "Injected" }],
  useConnect: () => ({ mutate: vi.fn(), error: state.connectError }),
  useDisconnect: () => ({ mutate: vi.fn() }),
  useSwitchChain: () => ({ mutate: vi.fn(), error: state.switchError }),
}));

import { Wallet } from "./Wallet";

describe("Wallet", () => {
  test("shows why the wallet did not connect", () => {
    state.connectError = new Error("User rejected the request.\nVersion: viem@2");
    render(<Wallet />);
    expect(screen.getByRole("alert")).toHaveTextContent("User rejected the request.");
    state.connectError = null;
  });

  test("shows why the chain did not switch", () => {
    state.address = "0x0000000000000000000000000000000000000b20";
    state.chainId = 1;
    state.switchError = new Error("Unrecognized chain ID");
    render(<Wallet />);
    expect(screen.getByRole("button", { name: /Switch to chain/ })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Unrecognized chain ID");
    state.address = undefined;
    state.chainId = undefined;
    state.switchError = null;
  });
});
