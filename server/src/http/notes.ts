import { asc, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { voteNotes, type VoteNoteRow } from "../db/schema";

/** Reasons and mandates are model or user text: returned as plain JSON strings, never interpreted. */
export interface VoteNote {
  voter: string;
  support: boolean;
  reason: string | null;
  mandate: string | null;
  agent: string | null;
  /** v0.3: the delegate that signed this vote and note for the backer `voter`; null for a direct vote. */
  delegate: string | null;
  txHash: string;
  createdAt: string;
}

export const noteView = (n: VoteNoteRow): VoteNote => ({
  voter: n.voter,
  support: n.support,
  reason: n.reason,
  mandate: n.mandate,
  agent: n.agent,
  delegate: n.delegate,
  txHash: n.txHash,
  createdAt: n.createdAt.toISOString(),
});

export async function notesFor(db: Db, invoiceId: string): Promise<VoteNote[]> {
  const rows = await db.select().from(voteNotes).where(eq(voteNotes.invoiceId, invoiceId.toLowerCase())).orderBy(asc(voteNotes.createdAt));
  return rows.map(noteView);
}

/** The text a voter signs (EIP-191) to attach a note to a vote. JSON with a fixed key order: no field can spill into another. */
export function noteMessage(invoiceId: string, support: boolean, n: { reason?: string; mandate?: string; agent?: string }): string {
  return `Dol vote note ${JSON.stringify({ invoiceId: invoiceId.toLowerCase(), support, agent: n.agent ?? null, mandate: n.mandate ?? null, reason: n.reason ?? null })}`;
}
