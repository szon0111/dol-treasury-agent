// server/scripts/backer-agent/agent.ts
// A backer's agent: reads open proposals, applies the mandate, and votes as the backer's
// delegate (v0.3) with its own key. The purpose text is untrusted data written by the payee
// (or, for a milestone, by the founder). The model sees it only as data; its answer decides
// this backer's vote and nothing else.
import { formatUnits, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { WIND_DOWN_HASH } from "../../src/chain/treasury";
import { noteMessage } from "../../src/http/notes";
import { parseUsd, purposeHash } from "../../src/money";

export interface Mandate {
  name: string;
  maxUsd: string;
  text: string;
  /** How this backer votes on a wind-down. An explicit setting: never read from the wording. Default no. */
  windDown?: boolean;
}
type Terms = { invoiceId: Hex; payee: Address; amount: string; purposeHash: Hex };
export interface Proposal {
  kind: "payment" | "milestone" | "windDown";
  invoiceId: Hex;
  payee: Address;
  amount: { raw: string; usd: string };
  purpose: string;
  purposeHash: Hex;
  deadline: string;
  voted: boolean | null;
  typedData: { domain: never; types: never; message: Terms };
  delegateTypedData: { domain: never; types: never; message: Terms };
}
export interface Decision {
  support: boolean;
  reason: string;
}
export type Decide = (m: Mandate, p: Proposal) => Promise<Decision | null>;
export interface AgentAction {
  invoiceId: Hex;
  support?: boolean;
  reason?: string;
  txHash?: Hex;
  skipped?: string;
}

export const MAX_REASON = 280;

/** The purpose goes in as a JSON string with "<" escaped, so it cannot close or open a tag. */
export function userText(m: Mandate, p: Proposal): string {
  const data = (s: string) => JSON.stringify(s).replace(/</g, "\\u003c");
  if (p.kind === "milestone") {
    return [
      `<mandate>${data(m.text)}</mandate>`,
      `<milestone amount_usd=${data(p.amount.usd)} vote_deadline=${data(p.deadline)}>`,
      `<milestone_text>${data(p.purpose)}</milestone_text>`,
      "</milestone>",
      "The founder asks the backers to unlock this amount of extra spending for the milestone. Decide this backer's vote under the mandate.",
    ].join("\n");
  }
  return [
    `<mandate>${data(m.text)}</mandate>`,
    `<invoice amount_usd=${data(p.amount.usd)} payee=${data(p.payee)} vote_deadline=${data(p.deadline)}>`,
    `<invoice_purpose>${data(p.purpose)}</invoice_purpose>`,
    "</invoice>",
    "Decide this backer's vote on the invoice under the mandate.",
  ].join("\n");
}

/** A wind-down is never put to the model: yes only when the mandate names it. */
export function windDownDecision(m: Mandate): Decision {
  return m.windDown === true
    ? { support: true, reason: "My backer's mandate says to vote yes on a wind down. This is a fixed setting, not a model decision." }
    : { support: false, reason: "My backer's mandate does not allow a wind down, so I vote no. This is a fixed setting, not a model decision." };
}

/** Why the proposal's text or hashes cannot be trusted, or null when they agree. */
function hashProblem(p: Proposal): string | null {
  // The amount and payee the mandate is applied to must be the ones the vote signs.
  const m = p.delegateTypedData?.message;
  try {
    if (!m || BigInt(p.amount.raw) !== BigInt(m.amount) || p.payee.toLowerCase() !== m.payee.toLowerCase())
      return "the shown amount or payee is not the one the vote signs; not voting";
  } catch {
    return "the shown amount or payee is not the one the vote signs; not voting";
  }
  // The vote signs delegateTypedData.message.purposeHash: it must equal the record's hash.
  const signed = p.delegateTypedData?.message?.purposeHash?.toLowerCase();
  if (p.kind === "windDown") {
    // The wind-down text does not hash to its record: compare with keccak256("WIND_DOWN") instead.
    if (signed !== WIND_DOWN_HASH || p.purposeHash?.toLowerCase() !== WIND_DOWN_HASH)
      return "the wind-down record does not carry the WIND_DOWN hash; not voting";
    return null;
  }
  if (!signed || purposeHash(p.purpose).toLowerCase() !== signed || p.purposeHash?.toLowerCase() !== signed)
    return "the purpose text does not match the on-chain hash; not voting";
  return null;
}

export async function voteOnce(o: {
  baseUrl: string;
  /** The agent's own key: it signs as the backer's delegate. */
  key: Hex;
  /** The backer whose weight the agent votes with (delegateOf(backer) must be the agent). */
  backer: Address;
  mandate: Mandate;
  decide: Decide;
  decimals?: number;
  fetchImpl?: typeof fetch;
  log?: (s: string) => void;
  /** Vote only on proposals first seen at least delayMs ago (Fable fix 1: the 5 USD "no" alone rejects). */
  delayMs?: number;
  firstSeen?: Map<string, number>;
  nowMs?: () => number;
}): Promise<AgentAction[]> {
  const f = o.fetchImpl ?? fetch;
  const log = o.log ?? (() => {});
  const me = privateKeyToAccount(o.key);
  const base = o.baseUrl.replace(/\/$/, "");
  const proposals = (await (await f(`${base}/proposals?backer=${o.backer}`)).json()) as Proposal[];
  const maxRaw = parseUsd(o.mandate.maxUsd, o.decimals ?? 6);
  const out: AgentAction[] = [];
  for (const p of proposals) {
    if (p.voted === true) continue;
    if (o.delayMs && o.firstSeen) {
      const now = (o.nowMs ?? Date.now)();
      const seen = o.firstSeen.get(p.invoiceId) ?? now;
      o.firstSeen.set(p.invoiceId, seen);
      if (now - seen < o.delayMs) continue;
    }
    const problem = hashProblem(p);
    if (problem) {
      out.push({ invoiceId: p.invoiceId, skipped: problem });
      continue;
    }
    let d: Decision | null;
    if (p.kind === "windDown") {
      d = windDownDecision(o.mandate);
    } else if (BigInt(p.amount.raw) > maxRaw) {
      d = { support: false, reason: `${formatUnits(BigInt(p.amount.raw), o.decimals ?? 6)} USD is above my mandate's maximum of ${o.mandate.maxUsd} USD.` };
    } else {
      d = await o.decide(o.mandate, p).catch((e) => (log(`model error: ${(e as Error).message}`), null));
    }
    if (!d) {
      out.push({ invoiceId: p.invoiceId, skipped: "the model gave no decision; not voting" });
      continue;
    }
    const reason = d.reason.slice(0, MAX_REASON);
    const t = p.delegateTypedData;
    const m = t.message;
    const signature = await me.signTypedData({
      domain: t.domain,
      types: t.types,
      primaryType: "DelegateVote",
      message: { invoiceId: m.invoiceId, payee: m.payee, amount: BigInt(m.amount), purposeHash: m.purposeHash, support: d.support, backer: o.backer },
    } as never);
    const note = { reason, mandate: o.mandate.text, agent: o.mandate.name };
    const res = await f(`${base}/proposals/${p.invoiceId}/vote`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        support: d.support,
        backer: o.backer,
        signature,
        ...note,
        noteSignature: await me.signMessage({ message: noteMessage(p.invoiceId, d.support, note) }),
      }),
    });
    const body = (await res.json()) as { txHash?: Hex; error?: string };
    if (!res.ok || !body.txHash) {
      out.push({ invoiceId: p.invoiceId, skipped: `the relay refused the vote: ${res.status} ${body.error ?? ""}`.trim() });
      continue;
    }
    log(`${p.kind} ${p.invoiceId} ${d.support ? "YES" : "NO"} ${body.txHash} ${reason}`);
    out.push({ invoiceId: p.invoiceId, support: d.support, reason, txHash: body.txHash });
  }
  return out;
}
