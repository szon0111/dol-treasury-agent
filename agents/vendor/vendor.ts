// Sample vendor agent, "Seoul Print Co." (gap C7). No language model, so the demo is repeatable.
// It learns the endpoint and the field names from the JSON block in /pay.md.

export interface PaySpec {
  endpoint: string;
  method: string;
  fields: Record<string, string>;
  status: string;
}

export interface VendorRun {
  baseUrl: string;
  key: string;
  payee: string;
  amounts: string[];
  pollMs?: number;
  timeoutMs?: number;
  log?: (s: string) => void;
  onStatus?: (invoiceId: string, status: string, amount: string) => Promise<void> | void;
}

const TERMINAL = new Set(["paid", "rejected", "failed", "stuck"]);

/** The demo vendor's bills (DEMO_SCALE=10 amounts); any other amount gets a plain order line. */
const PURPOSES: Record<string, string> = {
  "0.5": "Seoul Print Co. agent: 50 flyers for Demo Day",
  "5": "Seoul Print Co. agent: banner and 200 flyers for Demo Day",
  "3": "Seoul Print Co. agent: rush delivery fee",
};
export const vendorPurpose = (amount: string): string => PURPOSES[amount] ?? `Seoul Print Co. agent: order for ${amount} USD`;

export async function readPayMd(baseUrl: string): Promise<PaySpec> {
  const md = await (await fetch(`${baseUrl.replace(/\/$/, "")}/pay.md`)).text();
  const m = md.match(/```json\n([\s\S]*?)\n```/);
  if (!m) throw new Error("pay.md has no JSON block");
  const spec = JSON.parse(m[1]!) as PaySpec;
  for (const f of ["payee", "amount", "purpose"]) if (!(f in spec.fields)) throw new Error(`pay.md does not list the field ${f}`);
  return spec;
}

export async function runVendor(o: VendorRun): Promise<{ invoiceId: string; amount: string; status: string }[]> {
  const log = o.log ?? console.log;
  const spec = await readPayMd(o.baseUrl);
  const results: { invoiceId: string; amount: string; status: string }[] = [];
  for (const amount of o.amounts) {
    const res = await fetch(spec.endpoint, {
      method: spec.method,
      headers: { authorization: `Bearer ${o.key}`, "content-type": "application/json" },
      body: JSON.stringify({ payee: o.payee, amount, purpose: vendorPurpose(amount) }),
    });
    const body = (await res.json()) as { invoiceId?: string; status?: string; error?: string };
    if (!body.invoiceId) throw new Error(`invoice for ${amount} USD refused: ${res.status} ${JSON.stringify(body)}`);
    const id = body.invoiceId;
    let status = body.status ?? "pending";
    log(`${amount} USD: ${id} ${status}`);
    await o.onStatus?.(id, status, amount);
    const deadline = Date.now() + (o.timeoutMs ?? 15 * 60_000);
    // One release can be open at a time, so wait for a final status before the next invoice.
    while (!TERMINAL.has(status)) {
      if (Date.now() > deadline) throw new Error(`invoice ${id} still ${status} after the timeout`);
      await Bun.sleep(o.pollMs ?? 3_000);
      const s = (await (await fetch(spec.status.replace("{invoiceId}", id))).json()) as { status: string };
      if (s.status !== status) {
        status = s.status;
        log(`${amount} USD: ${id} ${status}`);
        await o.onStatus?.(id, status, amount);
      }
    }
    results.push({ invoiceId: id, amount, status });
  }
  return results;
}

if (import.meta.main) {
  const [baseUrl, payee] = process.argv.slice(2);
  const key = process.env.VENDOR_KEY;
  if (!baseUrl || !payee || !key) {
    console.error("usage: VENDOR_KEY=<key> bun run agents/vendor/vendor.ts <baseUrl> <payee address>");
    process.exit(1);
  }
  const results = await runVendor({ baseUrl, key, payee, amounts: ["5", "50", "30"] });
  console.table(results);
}
