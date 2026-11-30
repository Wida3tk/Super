import { expect, it } from "vitest";
import { accountTypeOf, isPublicProvider, offersSupervision } from "./accountType";

it("keeps evaluator-only accounts off the public site and out of supervision", () => {
  expect(accountTypeOf({})).toBe("supervisor");
  expect(offersSupervision({ accountType: "supervisor" })).toBe(true);
  expect(offersSupervision({})).toBe(true);
  expect(offersSupervision({ accountType: "consultant" })).toBe(false);
  expect(offersSupervision({ accountType: "evaluator" })).toBe(false);
  expect(isPublicProvider({ accountType: "consultant" })).toBe(true);
  expect(isPublicProvider({ accountType: "evaluator" })).toBe(false);
});
