import { describe, expect, it } from "vitest";
import { applyDecision, clearanceNumber, clearanceOpen, type ClearanceData } from "./model";

const data: ClearanceData = { program: "إشراف الخبرة الميدانية", hours: "", total: "", start: "2025-01-05", clearDate: "" };
const full = { program: "إشراف QBA", hours: "100 ساعة", total: "18,975 ر.س", start: "2025-01-05", clearDate: "2026-12-17" };

describe("applyDecision", () => {
  it("issues for signing when no amount is owed or it was paid, with complete data", () => {
    for (const outcome of ["nodue", "paid"]) {
      const r = applyDecision({ status: "finance", data }, outcome, full);
      expect(r).toMatchObject({ ok: true, status: "signing", send: true, data: full });
    }
  });
  it("refuses to issue with missing fields or a clearance date before the start", () => {
    expect(applyDecision({ status: "finance", data }, "paid", { ...full, total: "" })).toMatchObject({ ok: false });
    expect(applyDecision({ status: "finance", data }, "paid", { ...full, clearDate: "2024-01-01" })).toMatchObject({ ok: false });
  });
  it("records an amount due without sending, and 'not required' without data", () => {
    expect(applyDecision({ status: "finance", data }, "due", { total: "500" })).toMatchObject({ ok: true, status: "due", send: false });
    expect(applyDecision({ status: "due", data }, "none", {})).toMatchObject({ ok: true, status: "not_required", send: false });
  });
  it("keeps signed and sent clearances unchanged", () => {
    expect(applyDecision({ status: "signed", data }, "paid", full)).toMatchObject({ ok: false });
    expect(applyDecision({ status: "signing", data }, "paid", full)).toMatchObject({ ok: false });
    expect(applyDecision({ status: "finance", data }, "maybe", full)).toMatchObject({ ok: false });
  });
});

describe("helpers", () => {
  it("numbers and open states", () => {
    expect(clearanceNumber(2026, "ab-12cd34ef99")).toBe("CLR-2026-AB12CD34");
    expect(clearanceOpen("due")).toBe(true);
    expect(clearanceOpen("signed")).toBe(false);
  });
});
