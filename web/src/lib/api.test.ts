import { afterEach, describe, expect, test, vi } from "vitest";
import { ApiError, getBacker, getProposals, getTreasury, postVote, type Proposal, type Treasury } from "./api";

afterEach(() => vi.unstubAllGlobals());

function stubFetch(status: number, body: unknown) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("api", () => {
  test("getTreasury reads /treasury", async () => {
    const f = stubFetch(200, { phase: "Funding" });
    expect((await getTreasury()).phase).toBe("Funding");
    expect(f).toHaveBeenCalledWith("/treasury", undefined);
  });

  test("getProposals passes the voter", async () => {
    const f = stubFetch(200, []);
    await getProposals("0x0000000000000000000000000000000000000001");
    expect(f).toHaveBeenCalledWith("/proposals?voter=0x0000000000000000000000000000000000000001", undefined);
    await getProposals();
    expect(f).toHaveBeenLastCalledWith("/proposals", undefined);
  });

  test("getBacker reads /backers/:address", async () => {
    const f = stubFetch(200, { isFounder: true });
    expect((await getBacker("0x0000000000000000000000000000000000000002")).isFounder).toBe(true);
    expect(f).toHaveBeenCalledWith("/backers/0x0000000000000000000000000000000000000002", undefined);
  });

  test("postVote sends support and signature as JSON", async () => {
    const f = stubFetch(200, { state: "Approved" });
    expect((await postVote(`0x${"11".repeat(32)}`, true, "0xabcd")).state).toBe("Approved");
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`/proposals/0x${"11".repeat(32)}/vote`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ support: true, signature: "0xabcd" });
  });

  test("a 200 answer that is not JSON throws ApiError, not an empty object", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>", { status: 200 })));
    const err = await getTreasury().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.message).toMatch(/not JSON/);
  });

  test("an error answer throws ApiError with the server's message", async () => {
    stubFetch(403, { error: "the signature is not from a backer, or it signs other terms" });
    const err = await postVote(`0x${"11".repeat(32)}`, true, "0xabcd").catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(403);
    expect(err.message).toMatch(/not from a backer/);
  });
});

// Compile-time checks: `bun run typecheck` fails until the v0.3 fields exist.
describe("v0.3 fields", () => {
  const money = { raw: "1000000", usd: "1" };

  test("the treasury carries spendable, returnsHeld, milestoneBudget and windDown", async () => {
    stubFetch(200, { phase: "WoundDown", spendable: money, returnsHeld: money, milestoneBudget: money, windDown: { id: `0x${"aa".repeat(32)}`, state: "Approved" } });
    const t = await getTreasury();
    const phase: Treasury["phase"] = "WoundDown";
    expect(t.phase).toBe(phase);
    expect(t.spendable.usd).toBe("1");
    expect(t.returnsHeld.raw).toBe("1000000");
    expect(t.milestoneBudget.usd).toBe("1");
    expect(t.windDown?.state).toBe("Approved");
  });

  test("a proposal has a kind and a delegate template", async () => {
    stubFetch(200, [{ kind: "windDown", delegateTypedData: { primaryType: "DelegateVote", message: { amount: "0" } } }]);
    const [p] = await getProposals();
    const kind: Proposal["kind"] = "windDown";
    expect(p!.kind).toBe(kind);
    expect(p!.delegateTypedData.primaryType).toBe("DelegateVote");
  });

  test("a backer has a delegate, claimable returns, an exitable share and what it took", async () => {
    stubFetch(200, { delegate: null, claimableReturns: money, exitable: money, exited: money });
    const b = await getBacker("0x0000000000000000000000000000000000000002");
    expect(b.delegate).toBeNull();
    expect(b.claimableReturns.usd).toBe("1");
    expect(b.exitable.usd).toBe("1");
    expect(b.exited.usd).toBe("1");
  });
});
