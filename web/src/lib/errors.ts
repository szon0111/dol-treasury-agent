/** The first line of a wallet or RPC error, for the page. */
export function shortError(e: unknown): string {
  const msg = e instanceof Error ? ((e as { shortMessage?: string }).shortMessage ?? e.message) : String(e);
  return msg.split("\n")[0]!.slice(0, 200);
}
