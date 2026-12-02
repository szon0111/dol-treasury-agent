// server/scripts/backer-agent/keys.ts
// server/.rehearsal/keys.json (git-ignored, mode 0600). v0.3: each backer agent has its own
// key (agent50, agent30), so the backer's key is used once, to name the agent as delegate.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Hex } from "viem";
import { generatePrivateKey } from "viem/accounts";

export const KEYS_FILE = `${import.meta.dir}/../../.rehearsal/keys.json`;
export const AGENT_KEY_NAMES = { b50: "agent50", b30: "agent30" } as const;

/** Reads the key file, adding any missing agent key. Never prints a key. */
export function loadKeys(file = KEYS_FILE): Record<string, Hex> {
  mkdirSync(dirname(file), { recursive: true });
  const keys = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, Hex>) : {};
  let changed = !existsSync(file);
  for (const name of Object.values(AGENT_KEY_NAMES)) {
    if (!keys[name]) {
      keys[name] = generatePrivateKey();
      changed = true;
    }
  }
  if (changed) writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
  chmodSync(file, 0o600);
  return keys;
}
