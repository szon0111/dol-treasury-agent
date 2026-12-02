import { afterEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { hspEvents, invoices } from "../src/db/schema";
import { USD } from "./helpers/anvil";
import { makeWorld, type World } from "./helpers/world";

let w: World;
afterEach(() => w?.stop());

describe("payer: happy path", () => {
  test("an approved invoice is ordered, released, signed, paid and recorded", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    const vendorBefore = await w.chain.tokenBalance(w.fx.addr.vendor);
    await w.payer().tick();

    const p = await w.chain.getPayment(id);
    expect(p.state).toBe("Paid");
    expect(await w.chain.tokenBalance(w.fx.addr.vendor)).toBe(vendorBefore + 5n * USD);
    expect(await w.chain.tokenBalance(w.fx.addr.agent)).toBe(0n);
    const row = await w.row(id);
    expect(row.payerStep).toBe("settled");
    expect(row.contractState).toBe("paid");
    expect(row.paymentTxHash).toBe(p.txHash);
    const receipt = await w.fx.client.getTransactionReceipt({ hash: row.paymentTxHash });
    expect(receipt.status).toBe("success");
    expect(w.hsp.calls).toEqual(["create_order", "get_order", "prepare_payment", "finalize_payment", "submit_payment", "query_payment"]);
  });

  test("every HSP call leaves an hsp_events row", async () => {
    w = await makeWorld();
    await w.invoice("5");
    await w.payer().tick();
    const rows = await w.db.select().from(hspEvents);
    expect(rows.map((r) => r.tool)).toEqual(["create_order", "get_order", "prepare_payment", "finalize_payment", "submit_payment", "query_payment"]);
  });

  test("an invoice still in Voting is not touched", async () => {
    w = await makeWorld();
    const id = await w.invoice("50");
    await w.payer().tick();
    expect(w.hsp.calls).toEqual([]);
    expect((await w.row(id)).payerStep).toBeNull();
  });
});

describe("payer: never signs unless release succeeded", () => {
  test("a stand-in order with another pay_to is stuck before release", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    const real = w.hsp.getOrder.bind(w.hsp);
    w.hsp.getOrder = async (flowId: string) => {
      const o = await real(flowId);
      return { ...o, method_data: [{ data: { pay_to: w.fx.addr.b50, chain_id: w.chain.chainId, contract_address: await w.chain.token() } }] };
    };
    await w.payer().tick();
    const row = await w.row(id);
    expect(row.payerStep).toBe("stuck");
    expect(row.statusReason).toContain("order pay_to is not the payee");
    expect((await w.chain.getPayment(id)).state).toBe("Approved");
    expect(w.hsp.calls).not.toContain("prepare_payment");
  });

  test("a quote above the release cap is never released or signed", async () => {
    w = await makeWorld({ standin: { feeBps: 1000 } });
    const id = await w.invoice("5");
    await w.payer().tick();
    expect(w.hsp.calls).not.toContain("finalize_payment");
    expect((await w.chain.getPayment(id)).state).toBe("Approved");
    expect(await w.chain.tokenBalance(w.fx.addr.agent)).toBe(0n);
    const row = await w.row(id);
    expect(row.payerStep).toBe("stuck");
    expect(row.statusReason).toMatch(/above the release cap/);
  });

  test("an invoice waits without calling HSP while another release is open", async () => {
    w = await makeWorld();
    const a = await w.invoice("5");
    const b = await w.invoice("5");
    await w.chain.release(a, 5n * USD); // another release is open
    await w.db.update(invoices).set({ payerStep: "stuck" }).where(eq(invoices.id, a)); // keep the payer off invoice a
    await w.payer().tick();
    expect(w.hsp.calls).toEqual([]);
    expect((await w.row(b)).payerStep).toBeNull();
  });

  test("a reverted release is never signed", async () => {
    w = await makeWorld();
    const id = await w.invoice("5");
    w.chain.release = async () => {
      throw new Error("release reverted");
    };
    await w.payer().tick();
    expect(w.hsp.calls).toEqual(["create_order", "get_order", "prepare_payment"]);
    const row = await w.row(id);
    expect(row.payerStep).toBe("ordered");
    expect(row.statusReason).toMatch(/release reverted/);
    expect((await w.chain.getPayment(id)).state).toBe("Approved");
  });
});
