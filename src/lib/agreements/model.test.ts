import { describe, expect, it } from "vitest";
import { documentNumber, nextActor, pricingErrors, suggestedClientRate, supervisorHourlyRate, totals, validNationalId, validSignature } from "./model";

describe("agreement pricing", () => {
  it("matches the signed quote of a QBA trainee (beginner QBA supervisor, 100 h over 18 months)", () => {
    const rate = suggestedClientRate("QBA", supervisorHourlyRate("QBA", "beginner"));
    expect(rate).toBe(92.4);
    const t = totals({ license: "QBA", hours: 100, months: 18, clientRate: rate!, discount: 0 });
    expect(t).toMatchObject({ subtotal: 9240, vat: 1386, total: 10626, monthly: 590.33, lastMonthly: 590.39 });
  });

  it("prices the sheet's other tiers", () => {
    expect(suggestedClientRate("QBA", supervisorHourlyRate("BCBA-D", "expert"))).toBe(132);
    expect(suggestedClientRate("QASP-S", supervisorHourlyRate("QBA", "expert"))).toBe(116.4);
    expect(totals({ license: "QASP-S", hours: 50, months: 12, clientRate: 108, discount: 0 }).total).toBe(6210);
  });

  it("charges ABAT per month at the flat rate", () => {
    expect(suggestedClientRate("ABAT", 77)).toBe(100);
    expect(totals({ license: "ABAT", hours: 1, months: 12, clientRate: 100, discount: 0 })).toMatchObject({ totalHours: 12, subtotal: 1200, vat: 180, total: 1380, monthly: 115 });
  });

  it("applies a manual discount before VAT", () => {
    expect(totals({ license: "QBA", hours: 100, months: 18, clientRate: 92.4, discount: 240 })).toMatchObject({ subtotal: 9000, vat: 1350, total: 10350 });
  });

  it("rejects bad input", () => {
    expect(pricingErrors({ license: "QBA", hours: 0, months: 18, clientRate: 92.4, discount: 0 })).not.toHaveLength(0);
    expect(pricingErrors({ license: "QBA", hours: 100, months: 18, clientRate: 92.4, discount: 9240 })).not.toHaveLength(0);
    expect(pricingErrors({ license: "QBA", hours: 100, months: 18, clientRate: 92.4, discount: 0 })).toHaveLength(0);
  });
});

describe("agreement flow helpers", () => {
  it("numbers documents", () => expect(documentNumber("Q", 2026, 7)).toBe("SLK-Q-2026-0007"));
  it("knows who signs next", () => {
    expect(nextActor("quote_sent")).toBe("trainee");
    expect(nextActor("supervisor_signing")).toBe("supervisor");
    expect(nextActor("admin_review")).toBe("admin");
    expect(nextActor("approved")).toBeNull();
  });
  it("validates ids and signatures", () => {
    expect(validNationalId("1012345678")).toBe(true);
    expect(validNationalId("3012345678")).toBe(false);
    expect(validSignature("data:image/png;base64," + "A".repeat(2000))).toBe(true);
    expect(validSignature("data:image/png;base64,AAAA")).toBe(false);
    expect(validSignature("javascript:alert(1)")).toBe(false);
  });
});
