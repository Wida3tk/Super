import { describe, expect, it } from "vitest";
import { defaultPackage, isMonthly, serviceOf, serviceTitle, addMonths, documentNumber, installmentSchedule, isOverdue, paidTotal, validPaymentLink, nextActor, pricingErrors, suggestedClientRate, supervisorHourlyRate, totals, validNationalId, validSignature, reminderDue } from "./model";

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

  it("sells post-licence supervision as a monthly package for every licence", () => {
    // Sheet «نموذج الإشراف بعد الرخصة 2025»: QASP-S with a 110 supervisor, 1/4/7 hours a month.
    const rate = suggestedClientRate("QASP-S", supervisorHourlyRate("BCBA", "expert"));
    expect(rate).toBe(132);
    const p = { license: "QASP-S" as const, service: "post_license" as const, hours: 4, months: 12, clientRate: rate!, discount: 0 };
    expect(isMonthly(p)).toBe(true);
    expect(totals(p)).toMatchObject({ totalHours: 48, subtotal: 6336 });
    expect(defaultPackage("QBA", "post_license")).toEqual({ hours: 1, months: 12 });
    expect(defaultPackage("QBA", "fieldwork")).toEqual({ hours: 100, months: 18 });
    expect(serviceTitle({ license: "ABAT", service: "post_license" })).toBe("إشراف بعد الرخصة 5% · فني تحليل السلوك ABAT");
  });

  it("keeps older offers as they were issued", () => {
    expect(serviceOf({ license: "QBA" })).toBe("fieldwork");
    expect(serviceOf({ license: "ABAT" })).toBe("post_license");
    expect(isMonthly({ license: "QBA" })).toBe(false);
    expect(pricingErrors({ license: "ABAT", service: "fieldwork", hours: 1, months: 12, clientRate: 100, discount: 0 })).not.toHaveLength(0);
    expect(pricingErrors({ license: "QBA", service: "post_license", hours: 40, months: 12, clientRate: 92.4, discount: 0 })).not.toHaveLength(0);
    expect(pricingErrors({ license: "QBA", service: "post_license", hours: 7, months: 12, clientRate: 92.4, discount: 0 })).toHaveLength(0);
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

describe("instalments", () => {
  it("adds months and clamps to the month's last day", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-12-15", 2)).toBe("2027-02-15");
    expect(addMonths("2026-03-10", 0)).toBe("2026-03-10");
  });

  it("splits the agreement into monthly instalments that add up to the total", () => {
    const p = { license: "QBA" as const, hours: 100, months: 18, clientRate: 92.4, discount: 0 };
    const items = installmentSchedule(p, "2026-12-08", 1, "TX1");
    expect(items).toHaveLength(18);
    expect(items[0]).toMatchObject({ id: "i1", status: "paid", paidAt: "2026-12-08", reference: "TX1", amount: 590.33, dueDate: "2026-12-08" });
    expect(items[1]).toMatchObject({ status: "due", dueDate: "2027-01-08" });
    expect(items[17]).toMatchObject({ amount: 590.39, dueDate: "2028-05-08" });
    expect(Math.round(items.reduce((s, x) => s + x.amount, 0) * 100) / 100).toBe(10626);
    expect(paidTotal(items)).toBe(590.33);
  });

  it("marks several instalments paid when paid ahead", () => {
    const items = installmentSchedule({ license: "QASP-S", hours: 50, months: 12, clientRate: 108, discount: 0 }, "2026-12-08", 12);
    expect(items.every((x) => x.status === "paid")).toBe(true);
    expect(paidTotal(items)).toBe(6210);
  });

  it("flags unpaid instalments past due", () => {
    expect(isOverdue({ status: "due", dueDate: "2026-12-01" }, "2026-12-08")).toBe(true);
    expect(isOverdue({ status: "due", dueDate: "2026-12-08" }, "2026-12-08")).toBe(false);
    expect(isOverdue({ status: "paid", dueDate: "2026-11-01" }, "2026-12-08")).toBe(false);
  });

  it("accepts only https payment links", () => {
    expect(validPaymentLink("https://pay.example.com/x?id=1")).toBe(true);
    expect(validPaymentLink("http://pay.example.com")).toBe(false);
    expect(validPaymentLink("javascript:alert(1)")).toBe(false);
    expect(validPaymentLink("")).toBe(false);
  });
});

describe("automatic signing reminders", () => {
  const base = { createdAt: "2026-12-01T08:00:00Z", validUntil: "2026-12-15", log: [] as { e: string; at: string; by: string; who: string }[] };
  const at = (iso: string) => new Date(iso);

  it("waits two days, then reminds whoever is next", () => {
    expect(reminderDue({ ...base, status: "quote_sent" }, at("2026-12-02T08:00:00Z"))).toBeNull();
    expect(reminderDue({ ...base, status: "quote_sent" }, at("2026-12-03T08:00:00Z"))).toEqual({ who: "trainee", count: 1, last: false });
    expect(reminderDue({ ...base, status: "trainee_signing", quoteAcceptedAt: "2026-12-05T10:00:00Z" }, at("2026-12-06T08:00:00Z"))).toBeNull();
    expect(reminderDue({ ...base, status: "trainee_signing", quoteAcceptedAt: "2026-12-05T10:00:00Z" }, at("2026-12-07T08:00:00Z"))?.who).toBe("trainee");
    expect(reminderDue({ ...base, status: "supervisor_signing", traineeSignedAt: "2026-12-05T10:00:00Z" }, at("2026-12-07T08:00:00Z"))?.who).toBe("supervisor");
  });

  it("counts reminders per step, restarts the wait after a manual resend, and stops after three", () => {
    const step = { ...base, status: "supervisor_signing" as const, traineeSignedAt: "2026-12-01T08:00:00Z" };
    const r = (at: string, e = "auto_reminder") => ({ e, at, by: "system", who: "system" });
    expect(reminderDue({ ...step, log: [r("2026-12-03T08:00:00Z")] }, at("2026-12-04T08:00:00Z"))).toBeNull();
    expect(reminderDue({ ...step, log: [r("2026-12-03T08:00:00Z")] }, at("2026-12-05T08:00:00Z"))).toEqual({ who: "supervisor", count: 2, last: false });
    expect(reminderDue({ ...step, log: [r("2026-12-03T08:00:00Z"), r("2026-12-05T08:00:00Z", "resent")] }, at("2026-12-06T08:00:00Z"))).toBeNull();
    expect(reminderDue({ ...step, log: [r("2026-12-03T08:00:00Z"), r("2026-12-05T08:00:00Z")] }, at("2026-12-07T08:00:00Z"))).toEqual({ who: "supervisor", count: 3, last: true });
    expect(reminderDue({ ...step, log: [r("2026-12-03T08:00:00Z"), r("2026-12-05T08:00:00Z"), r("2026-12-07T08:00:00Z")] }, at("2026-12-20T08:00:00Z"))).toBeNull();
    // Reminders from the trainee's earlier step do not count for the supervisor.
    expect(reminderDue({ ...step, traineeSignedAt: "2026-12-10T08:00:00Z", log: [r("2026-12-03T08:00:00Z"), r("2026-12-05T08:00:00Z"), r("2026-12-07T08:00:00Z")] }, at("2026-12-12T08:00:00Z"))?.count).toBe(1);
  });

  it("never reminds on an expired quote or a finished, cancelled or payment step", () => {
    expect(reminderDue({ ...base, status: "quote_sent", validUntil: "2026-12-02" }, at("2026-12-03T08:00:00Z"))).toBeNull();
    for (const status of ["payment_pending", "admin_review", "approved", "cancelled"] as const) {
      expect(reminderDue({ ...base, status, traineeSignedAt: "2026-12-01T08:00:00Z" }, at("2026-12-09T08:00:00Z"))).toBeNull();
    }
  });
});

import { AGREEMENT_ON_HOLD, agreementEditable, agreementHeld } from "./model";
describe("agreement hold", () => {
  it("holds only the unreleased trainee agreement step, and only while switched on", () => {
    expect(agreementHeld({ status: "trainee_signing" })).toBe(AGREEMENT_ON_HOLD);
    expect(agreementHeld({ status: "trainee_signing", agreementSentAt: "2026-12-15T10:00:00Z" })).toBe(false);
    for (const status of ["quote_sent", "supervisor_signing", "payment_pending", "approved"] as const) expect(agreementHeld({ status })).toBe(false);
  });
  it("lets finance change the file only before anyone signs it", () => {
    expect(agreementEditable({ status: "quote_sent" })).toBe(true);
    expect(agreementEditable({ status: "trainee_signing" })).toBe(true);
    for (const status of ["supervisor_signing", "payment_pending", "admin_review", "approved", "cancelled"] as const) expect(agreementEditable({ status })).toBe(false);
  });
});
