import { BaseError } from "viem";
import { revertName } from "./chain/treasury";

/**
 * Error text that is safe to store in a status reason, which GET /invoices/:id
 * shows to anyone: the revert name when there is one, otherwise the message
 * with every URL removed (an RPC URL can hold an API key).
 */
export function safeError(e: unknown): string {
  const name = revertName(e);
  if (name) return name;
  const text = e instanceof BaseError ? `${e.shortMessage}${e.details ? `: ${e.details}` : ""}` : String(e);
  return text.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<url>").slice(0, 300);
}
