import { expect, test } from "bun:test";
import { runJobs } from "../src/main";

test("a failing job is logged without its RPC URL, and later jobs still run", async () => {
  const lines: string[] = [];
  let ran = false;
  await runJobs(
    [
      ["sync", async () => { throw new Error("HTTP request failed. URL: https://rpc.example/v1/secret-key-123"); }],
      ["payer", async () => { ran = true; }],
    ],
    (s) => lines.push(s),
  );
  expect(lines.join("\n")).toMatch(/sync failed/);
  expect(lines.join("\n")).not.toMatch(/secret-key-123/);
  expect(ran).toBe(true);
});
