import { desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { formatUnits, getAddress, isAddress, zeroAddress, zeroHash, recoverMessageAddress, recoverTypedDataAddress, type Hex } from "viem";
import { z } from "zod";
import { GovernanceIndex } from "../chain/governance";
import { DELEGATE_VOTE_TYPES, revertName, VOTE_TYPES, type Payment, type RecordKind } from "../chain/treasury";
import { invoices, voteNotes } from "../db/schema";
import { syncOne } from "../jobs/sync";
import { guestDeskOn } from "./guest";
import { noteMessage, notesFor } from "./notes";
import { publicView } from "./status";
import { INVOICE_ID, type AppDeps } from "./vendor";

const VoteBody = z.object({
  support: z.boolean(),
  signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
  // Plan 5: a backer agent's reason and mandate. Not signed; stored only with a vote that went on-chain.
  reason: z.string().max(280).optional(),
  mandate: z.string().max(500).optional(),
  agent: z.string().max(80).optional(),
  // EIP-191 signature by the voter over noteMessage(...): the note is the voter's own text.
  noteSignature: z.string().regex(/^0x[0-9a-fA-F]+$/).optional(),
  // v0.3: vote for this backer as its delegate; `signature` is then a DelegateVote signature.
  backer: z.string().optional(),
});

/** The text shown for every wind-down record. It does NOT hash to the record's purposeHash (keccak256("WIND_DOWN")). */
export const WIND_DOWN_PURPOSE = "Wind down the treasury: stop all payments and return the money to the backers.";

export type { VoteNote } from "./notes";
export type { InvoiceRecord } from "./record";

async function defaultFetchIp(): Promise<string> {
  const res = await fetch("https://api.ipify.org?format=json", { signal: AbortSignal.timeout(5_000) });
  return ((await res.json()) as { ip: string }).ip;
}

export function backerRoutes(d: AppDeps): Hono {
  const r = new Hono();
  const money = (v: bigint) => ({ raw: v.toString(), usd: formatUnits(v, d.decimals) });
  const governance = new GovernanceIndex(d.chain);
  // Every open page polls every 3 s; reuse chain reads briefly so viewers do not load the RPC that payments use.
  const cache = new Map<string, { at: number; value: Promise<unknown> }>();
  function cached<T>(key: string, read: () => Promise<T>): Promise<T> {
    const ms = d.readCacheMs ?? 0;
    const hit = cache.get(key);
    if (ms > 0 && hit && Date.now() - hit.at < ms) return hit.value as Promise<T>;
    const value = read();
    if (ms > 0) {
      cache.set(key, { at: Date.now(), value });
      value.catch(() => cache.delete(key));
      if (cache.size > 1_000) cache.clear();
    }
    return value;
  }

  /** The latest wind-down record, or null before the first proposal. */
  async function latestWindDown(): Promise<{ id: Hex; state: string } | null> {
    const id = await d.chain.windDownId();
    if (id === zeroHash) return null;
    return { id, state: (await d.chain.getPayment(id)).state };
  }

  r.get("/treasury", async (c) => {
    const { chain } = d;
    const [[phase, budget, left, spent, total, closedAt, notice, treasuryBalance, agentBalance, founder, token], [spendable, returnsHeld, milestoneBudget, windDown]] =
      await cached("treasury", () =>
        Promise.all([
          Promise.all([
            chain.phase(), chain.monthlyBudget(), chain.budgetLeft(), chain.spentThisPeriod(), chain.totalContributed(),
            chain.closedAt(), chain.noticePeriod(), chain.tokenBalance(chain.address), chain.tokenBalance(chain.agent.address),
            chain.founder(), chain.token(),
          ]),
          Promise.all([chain.spendable(), chain.returnsHeld(), chain.milestoneBudget(), latestWindDown()]),
        ]),
      );
    const recent = await d.db.select().from(invoices).orderBy(desc(invoices.createdAt)).limit(20);
    return c.json({
      hspMode: d.cfg.HSP_MODE,
      guestDesk: guestDeskOn(d) ? { maxUsd: d.cfg.GUEST_DESK_MAX_USD } : null,
      founder,
      canMint: canMintFor(d.cfg.HSP_MODE, chain.chainId),
      banner: d.cfg.HSP_MODE === "standin" ? "HSP stand-in: no real payment" : null,
      chainId: chain.chainId,
      treasury: chain.address,
      token,
      decimals: d.decimals,
      phase,
      closedAt: closedAt > 0n ? new Date(Number(closedAt) * 1000).toISOString() : null,
      noticePeriod: Number(notice),
      monthlyBudget: money(budget),
      budgetLeft: money(left),
      spentThisPeriod: money(spent),
      totalContributed: money(total),
      treasuryBalance: money(treasuryBalance),
      agentWalletBalance: money(agentBalance),
      spendable: money(spendable),
      returnsHeld: money(returnsHeld),
      milestoneBudget: money(milestoneBudget),
      windDown,
      payments: await Promise.all(recent.map(async (row) => ({ ...publicView(row), votes: await notesFor(d.db, row.id) }))),
    });
  });

  r.get("/proposals", async (c) => {
    const asAddress = (q: string | undefined) => (q && isAddress(q) ? getAddress(q) : null);
    // ?backer= (v0.3, for delegates): has this backer's weight voted. ?voter= asks the same of the
    // signer's own address; when both are given, backer wins.
    const who = asAddress(c.req.query("backer")) ?? asAddress(c.req.query("voter"));
    const rows = await d.db.select().from(invoices).where(eq(invoices.contractState, "voting")).orderBy(desc(invoices.createdAt));
    const total = await d.chain.totalContributed();
    const records: { id: Hex; kind: RecordKind; p: Payment; purpose: string }[] = [];
    for (const row of rows) {
      const p = await d.chain.getPayment(row.id as Hex);
      if (p.state === "Voting") records.push({ id: row.id as Hex, kind: "payment", p, purpose: row.purpose });
    }
    for (const g of await governance.open()) {
      // Milestone text is untrusted plain text read from the chain; it hashes to purposeHash.
      const purpose = g.kind === "milestone" ? await d.chain.milestoneText(g.id) : g.kind === "windDown" ? WIND_DOWN_PURPOSE : "";
      records.push({ ...g, purpose });
    }
    // Every record has the same voting window, so the latest deadline is the newest record.
    records.sort((a, b) => (a.p.deadline === b.p.deadline ? 0 : a.p.deadline > b.p.deadline ? -1 : 1));
    const out = [];
    for (const { id, kind, p, purpose } of records) {
      const terms = { invoiceId: id, payee: p.payee, amount: p.amount.toString(), purposeHash: p.purposeHash };
      out.push({
        kind,
        invoiceId: id,
        payee: p.payee,
        amount: money(p.amount),
        purpose,
        purposeHash: p.purposeHash,
        deadline: new Date(Number(p.deadline) * 1000).toISOString(),
        yes: money(p.yes),
        no: money(p.no),
        totalContributed: money(total),
        voted: who ? await d.chain.hasVoted(id, who) : null,
        notes: await notesFor(d.db, id),
        typedData: { domain: d.chain.domain(), types: VOTE_TYPES, primaryType: "Vote", message: terms },
        delegateTypedData: { domain: d.chain.domain(), types: DELEGATE_VOTE_TYPES, primaryType: "DelegateVote", message: terms },
      });
    }
    return c.json(out);
  });

  r.post("/proposals/:id/vote", async (c) => {
    const id = c.req.param("id");
    if (!INVOICE_ID.test(id)) return c.json({ error: "invoice ID must be 0x followed by 64 hex characters" }, 400);
    const parsed = VoteBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "body must have support (boolean) and signature (0x hex); reason at most 280 characters, mandate at most 500, agent at most 80" }, 400);
    const { support } = parsed.data;
    const signature = parsed.data.signature as Hex;
    const p = await d.chain.getPayment(id as Hex);
    if (p.state !== "Voting") return c.json({ error: `not open for votes (state ${p.state})` }, 409);
    if ((await d.chain.blockTime()) > p.deadline) return c.json({ error: "voting closed" }, 409);

    // v0.3: with `backer`, the signature is the backer's delegate's DelegateVote signature.
    const rawBacker = parsed.data.backer;
    if (rawBacker !== undefined && !isAddress(rawBacker)) return c.json({ error: "backer must be a 0x address" }, 400);
    const backerParam = rawBacker === undefined ? null : getAddress(rawBacker);
    const terms = { invoiceId: id as Hex, payee: p.payee, amount: p.amount, purposeHash: p.purposeHash, support };

    let signer: Hex;
    try {
      signer = backerParam
        ? await recoverTypedDataAddress({ domain: d.chain.domain(), types: DELEGATE_VOTE_TYPES, primaryType: "DelegateVote", message: { ...terms, backer: backerParam }, signature })
        : await recoverTypedDataAddress({ domain: d.chain.domain(), types: VOTE_TYPES, primaryType: "Vote", message: terms, signature });
    } catch {
      return c.json({ error: "malformed signature" }, 400);
    }
    // The address whose weight votes, and the delegate that signed for it (null for a direct vote).
    const backer = backerParam ?? signer;
    const delegate = backerParam ? signer : null;
    const { reason, mandate, agent } = parsed.data;
    const hasNote = reason !== undefined || mandate !== undefined || agent !== undefined;
    if (hasNote) {
      // The note is signed by whoever signed the vote: the backer, or the backer's delegate.
      let noteSigner: Hex | null = null;
      try {
        if (parsed.data.noteSignature)
          noteSigner = await recoverMessageAddress({ message: noteMessage(id, support, { reason, mandate, agent }), signature: parsed.data.noteSignature as Hex });
      } catch {
        noteSigner = null;
      }
      if (!noteSigner || noteSigner.toLowerCase() !== signer.toLowerCase()) return c.json({ error: "the note is not signed by the voter" }, 400);
    }
    // Checked before any transaction, so the relayer pays nothing for a bad vote.
    if (backerParam && (await d.chain.delegateOf(backerParam)).toLowerCase() !== signer.toLowerCase())
      return c.json({ error: "this address is not the backer's delegate", signer, backer }, 403);
    if ((await d.chain.weightOf(backer)) === 0n) return c.json({ error: "the signature is not from a backer, or it signs other terms", signer }, 403);
    if (await d.chain.hasVoted(id as Hex, backer)) return c.json({ error: "this backer already voted", signer }, 409);

    let txHash: Hex;
    try {
      txHash = backerParam
        ? await d.chain.voteBySigFor(id as Hex, backerParam, support, signature)
        : await d.chain.voteBySig(id as Hex, support, signature);
    } catch (e) {
      const name = revertName(e);
      if (name) return c.json({ error: name, signer }, 409);
      throw e;
    }
    try {
      await d.db.insert(voteNotes).values({
        invoiceId: id.toLowerCase(), voter: backer, delegate, support, txHash,
        reason: parsed.data.reason ?? null, mandate: parsed.data.mandate ?? null, agent: parsed.data.agent ?? null,
      });
    } catch (e) {
      // The vote is on-chain; a lost note must not turn it into a reported failure (Fable fix 9).
      console.error(`vote note for ${id} not stored: ${(e as Error).message}`);
    }
    const after = await syncOne(d.db, d.chain, id as Hex);
    return c.json({ signer, backer, delegate, txHash, state: after.state, yes: money(after.yes), no: money(after.no) });
  });

  r.get("/backers/:address", async (c) => {
    const a = c.req.param("address");
    if (!isAddress(a)) return c.json({ error: "address must be a 0x address" }, 400);
    const address = getAddress(a);
    const [contribution, balance, allowance, founder, delegate, claimable, exitable, exited] = await cached(`backer:${address}`, () =>
      Promise.all([
        d.chain.weightOf(address), d.chain.tokenBalance(address), d.chain.allowanceOf(address), d.chain.founder(),
        d.chain.delegateOf(address), d.chain.claimableReturns(address), d.chain.exitable(address), d.chain.exited(address),
      ]),
    );
    return c.json({
      address,
      contribution: money(contribution),
      tokenBalance: money(balance),
      allowance: allowance.toString(),
      isFounder: founder.toLowerCase() === address.toLowerCase(),
      delegate: delegate === zeroAddress ? null : getAddress(delegate),
      claimableReturns: money(claimable),
      exitable: money(exitable),
      exited: money(exited),
    });
  });

  r.get("/api/ip", async (c) => {
    try {
      return c.json({ ip: await (d.fetchIp ?? defaultFetchIp)() });
    } catch (e) {
      return c.json({ error: `could not read the outbound IP: ${String(e).slice(0, 200)}` }, 502);
    }
  });

  return r;
}

/**
 * MockUSD has an open mint, only on HSK testnet and local chains (gap B12). With live
 * HSP the treasury holds HSP's own token, which has no open mint.
 */
export function canMintFor(hspMode: "standin" | "live", chainId: number): boolean {
  return hspMode !== "live" && (chainId === 133 || chainId === 31337);
}
