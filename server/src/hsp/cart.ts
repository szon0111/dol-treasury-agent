import type { Address, Hex } from "viem";
import { parseUsd } from "../money";
import type { CartMandate, ChainConfig } from "./types";

/**
 * The live create_order cart (from the live schema that HSP returned on 1 December 2026 (tools/list; HashKey material, not published)). It holds no
 * purpose text: that is untrusted. details.id becomes HSP's payment_request_id and must
 * be unique per merchant, so it carries the time as well (a founder retry orders again).
 */
export function buildCartMandate(o: { invoiceId: Hex; amountUsd: string; payTo: Address; config: ChainConfig; now: Date }): CartMandate {
  const cents = parseUsd(o.amountUsd, 2); // throws on more than 2 decimals
  const value = `${cents / 100n}.${(cents % 100n).toString().padStart(2, "0")}`;
  return {
    contents: {
      id: o.invoiceId,
      user_cart_confirmation_required: false,
      payment_request: {
        method_data: [
          {
            supported_methods: "https://www.x402.org/",
            data: {
              x402Version: 2,
              network: o.config.network,
              chain_id: o.config.chainId,
              contract_address: o.config.token,
              pay_to: o.payTo,
              coin: o.config.symbol,
            },
          },
        ],
        details: {
          id: `${o.invoiceId}-${Math.floor(o.now.getTime() / 1000)}`,
          display_items: [],
          total: { label: "Dol payment", amount: { currency: "USD", value } },
        },
      },
      cart_expiry: new Date(o.now.getTime() + 15 * 60_000).toISOString(),
    },
  };
}

/** The USD value of a cart built above (stand-in only). */
export function cartUsd(cart: CartMandate): string {
  return (cart as { contents: { payment_request: { details: { total: { amount: { value: string } } } } } }).contents.payment_request.details.total.amount.value;
}
