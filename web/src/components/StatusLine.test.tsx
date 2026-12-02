import { describe, expect, test } from "vitest";
import { statusText } from "./StatusLine";

const s = {
  version: "0.2.0", hspMode: "live", chainId: 11155111, chainHead: { number: 1, ageSeconds: 7 },
  loop: { lastRunAt: "2026-12-03T00:00:00.000Z", failing: [] as string[] }, invoices: { open: 1, stuck: 0 },
};
const NOW = Date.parse("2026-12-03T00:00:04Z");

describe("statusText", () => {
  test("says the version, the chain head age, the payer's last run and the counts", () => {
    expect(statusText(s, NOW)).toBe("v0.2.0 · chain head 7 s old · payer ran 4 s ago · 1 open, 0 stuck");
  });
  test("names a failing job", () => {
    expect(statusText({ ...s, loop: { ...s.loop, failing: ["payer"] } }, NOW)).toContain("failing: payer");
  });
});
