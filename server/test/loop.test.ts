import { expect, test } from "bun:test";
import { startLoop } from "../src/jobs/loop";

test("stop waits for the job that is running", async () => {
  let finished = false;
  const stop = startLoop(async () => {
    await Bun.sleep(300);
    finished = true;
  }, 10);
  await Bun.sleep(50); // the first run has started
  await stop();
  expect(finished).toBe(true);
});
