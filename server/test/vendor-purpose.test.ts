import { expect, test } from "bun:test";
import { vendorPurpose } from "../../agents/vendor/vendor";

test("the demo vendor names what each bill is for", () => {
  expect(vendorPurpose("5")).toBe("Seoul Print Co. agent: banner and 200 flyers for Demo Day");
  expect(vendorPurpose("7")).toBe("Seoul Print Co. agent: order for 7 USD");
});
