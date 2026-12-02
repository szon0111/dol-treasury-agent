import { isAddress, type Address, type Hex } from "viem";
import { z } from "zod";

const address = z
  .string()
  .refine((v) => isAddress(v), "must be a 0x address")
  .transform((v) => v as Address);
const privateKey = z
  .string()
  .regex(/^0x[0-9a-fA-F]{64}$/, "must be a 0x-prefixed 32-byte hex key")
  .transform((v) => v as Hex);

const Env = z.object({
  HSP_MODE: z.enum(["standin", "live"]).default("standin"),
  HSP_URL: z.string().url().default("https://mcp-qa.hashkeymerchant.com/"),
  HSP_TOKEN_SYMBOL: z.string().min(1).default("USDC"),
  /** HSP's chain when it differs from the treasury's (ALLOW_SPLIT_NETWORKS, gap D2). */
  HSP_CHAIN_ID: z.coerce.number().int().positive().optional(),
  MERCHANT_NAME: z.string().min(1, "is required (gap C8)"),
  DATABASE_URL: z.string().min(1),
  RPC_URL: z.string().url(),
  CHAIN_ID: z.coerce.number().int().positive(),
  TREASURY_ADDRESS: address,
  AGENT_KEY: privateKey,
  RELAYER_KEY: privateKey,
  VENDOR_API_KEYS: z.string().default(""),
  VENDOR_RATE_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(60),
  // Plan 5 guest desk: on only when both GUEST_DESK_MAX_USD and GUEST_DESK_CODE are set (Fable fix 3).
  GUEST_DESK_MAX_USD: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
  GUEST_DESK_CODE: z.string().min(8).optional(),
  GUEST_DEFAULT_PAYEE: z.string().regex(/^0x[0-9a-fA-F]{40}$/).optional(),
  GUEST_RATE_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(12),
  PUBLIC_URL: z.string().url().default("http://localhost:8080"),
  PORT: z.coerce.number().int().positive().default(8080),
  ALLOW_SPLIT_NETWORKS: z.enum(["true", "false"]).default("false"),
});

export type Config = Omit<z.infer<typeof Env>, "VENDOR_API_KEYS" | "ALLOW_SPLIT_NETWORKS"> & {
  vendorKeys: string[];
  allowSplitNetworks: boolean;
};

export function loadConfig(env: Record<string, string | undefined>): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid settings: ${issues.join("; ")}`);
  }
  const { VENDOR_API_KEYS, ALLOW_SPLIT_NETWORKS, ...rest } = parsed.data;
  if (rest.MERCHANT_NAME !== rest.MERCHANT_NAME.trim()) {
    throw new Error("MERCHANT_NAME has leading or trailing spaces (gap C8)");
  }
  if (rest.AGENT_KEY.toLowerCase() === rest.RELAYER_KEY.toLowerCase()) {
    throw new Error("AGENT_KEY and RELAYER_KEY must be different wallets (gap C3)");
  }
  const vendorKeys = VENDOR_API_KEYS.split(",")
    .map((k) => k.trim())
    .filter((k) => k.length > 0);
  if (vendorKeys.some((k) => k.length < 24)) {
    throw new Error("each key in VENDOR_API_KEYS must be at least 24 characters");
  }
  return { ...rest, vendorKeys, allowSplitNetworks: ALLOW_SPLIT_NETWORKS === "true" };
}
