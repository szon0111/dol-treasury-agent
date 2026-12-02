import type { Db } from "../db/client";
import { hspEvents } from "../db/schema";
import { HspError } from "./types";

export function toJson(v: unknown): unknown {
  if (v === undefined) return null;
  return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));
}

/** Every HSP call leaves one hsp_events row (SPEC.md:139, gap C4). */
export async function logged<T>(db: Db, invoiceId: string | null, tool: string, request: unknown, fn: () => Promise<T>): Promise<T> {
  try {
    const response = await fn();
    await db.insert(hspEvents).values({ invoiceId, tool, request: toJson(request), response: toJson(response) });
    return response;
  } catch (e) {
    await db.insert(hspEvents).values({
      invoiceId,
      tool,
      request: toJson(request),
      error: String(e),
      gatewayCode: e instanceof HspError ? (e.code ?? null) : null,
    });
    throw e;
  }
}
