import { zeroAddress } from "viem";
import { describe, expect, test } from "vitest";
import { tokenAbi, treasuryAbi } from "./abi";
import { positionCalls, randomId } from "./positionCalls";

const T = { treasury: "0x04bbA5D893383F899F29b946Db2A34c7Ea8D2e7f", token: "0x76305ea38D7527F631F0eC42A2c96f6834876D90" } as const;
const c = positionCalls(T);
const D = "0x00000000000000000000000000000000000000d1";

describe("positionCalls", () => {
  test("delegate and revoke call setDelegate; revoke sends the zero address", () => {
    expect(c.setDelegate(D)).toEqual([{ address: T.treasury, abi: treasuryAbi, functionName: "setDelegate", args: [D] }]);
    expect(c.revokeDelegate()).toEqual([{ address: T.treasury, abi: treasuryAbi, functionName: "setDelegate", args: [zeroAddress] }]);
  });

  test("claim, wind-down and exit take no arguments", () => {
    expect(c.claimReturns()[0]).toMatchObject({ address: T.treasury, functionName: "claimReturns" });
    expect(c.proposeWindDown()[0]).toMatchObject({ address: T.treasury, functionName: "proposeWindDown" });
    expect(c.exit()[0]).toMatchObject({ address: T.treasury, functionName: "exit" });
  });

  test("payReturns approves first when the allowance is short", () => {
    expect(c.payReturns(5n, 4n)).toEqual([
      { address: T.token, abi: tokenAbi, functionName: "approve", args: [T.treasury, 5n] },
      { address: T.treasury, abi: treasuryAbi, functionName: "payReturns", args: [5n] },
    ]);
    expect(c.payReturns(5n, 5n)).toEqual([{ address: T.treasury, abi: treasuryAbi, functionName: "payReturns", args: [5n] }]);
  });

  test("proposeMilestone sends the id, the amount and the text", () => {
    const id = `0x${"ab".repeat(32)}` as const;
    expect(c.proposeMilestone(id, 40n, "Ship it")).toEqual([{ address: T.treasury, abi: treasuryAbi, functionName: "proposeMilestone", args: [id, 40n, "Ship it"] }]);
  });

  test("randomId is a fresh non-zero bytes32", () => {
    const a = randomId();
    expect(a).toMatch(/^0x[0-9a-f]{64}$/);
    expect(a).not.toBe(randomId());
    expect(a).not.toBe(`0x${"0".repeat(64)}`);
  });

  test("the ABI has the exact v0.3 signatures", () => {
    const sig = (name: string) => {
      const f = treasuryAbi.find((x) => x.name === name)!;
      return `${f.name}(${f.inputs.map((i) => i.type).join(",")})`;
    };
    expect(["setDelegate", "proposeWindDown", "exit", "payReturns", "claimReturns", "proposeMilestone"].map(sig)).toEqual([
      "setDelegate(address)",
      "proposeWindDown()",
      "exit()",
      "payReturns(uint256)",
      "claimReturns()",
      "proposeMilestone(bytes32,uint256,string)",
    ]);
  });
});
