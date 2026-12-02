import { TriangleAlert, Wallet as WalletIcon } from "lucide-react";
import { useConnect, useConnection, useConnectors, useDisconnect, useSwitchChain } from "wagmi";
import { Button } from "@/components/ui/button";
import { CHAIN_ID } from "../config";
import { shortAddr } from "../lib/format";
import { shortError } from "../lib/errors";

export function Wallet() {
  const c = useConnection();
  const connectors = useConnectors();
  const connect = useConnect();
  const disconnect = useDisconnect();
  const switchChain = useSwitchChain();

  const err = connect.error ?? switchChain.error;
  const errorText = err ? (
    <span role="alert" className="max-w-40 truncate text-destructive text-xs sm:max-w-56" title={shortError(err)}>
      {shortError(err)}
    </span>
  ) : null;

  if (!c.address) {
    const injected = connectors[0];
    return (
      <div className="flex items-center gap-2">
        {errorText}
        <Button disabled={!injected} onClick={() => injected && connect.mutate({ connector: injected })}>
          <WalletIcon />
          {injected ? "Connect wallet" : "No wallet found"}
        </Button>
      </div>
    );
  }
  if (c.chainId !== CHAIN_ID) {
    return (
      <div className="flex items-center gap-2">
        {errorText}
        <Button className="bg-status-warn text-white hover:bg-status-warn/90" onClick={() => switchChain.mutate({ chainId: CHAIN_ID })}>
          <TriangleAlert />
          Switch to chain {CHAIN_ID}
        </Button>
      </div>
    );
  }
  return (
    <Button variant="outline" className="font-mono" title="Disconnect" onClick={() => disconnect.mutate()}>
      <span aria-hidden className="size-2 rounded-full bg-status-ok" />
      {shortAddr(c.address)}
    </Button>
  );
}
