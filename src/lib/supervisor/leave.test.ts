import { describe, expect, it } from "vitest";
import { awayOn, bookedText, leavePeriod, validateRequest } from "./leave";

const today = "2026-12-24";
const ask = (p: Record<string, string> = {}) => validateRequest({ from: "2027-01-03", until: "2027-01-10", reason: "سفر", ...p }, today);

describe("supervisor leave request", () => {
  it("accepts a week's notice and flags less", () => {
    expect(ask()).toMatchObject({ from: "2027-01-03", until: "2027-01-10", shortNotice: false });
    expect(ask({ from: "2026-12-31" })).toMatchObject({ shortNotice: false });
    expect(ask({ from: "2026-12-30" })).toMatchObject({ shortNotice: true });
  });
  it("needs a cover plan only past two weeks", () => {
    expect(ask({ until: "2027-01-17" })).not.toHaveProperty("error");
    expect(ask({ until: "2027-01-18" })).toEqual({ error: "COVERAGE_REQUIRED" });
    expect(ask({ until: "2027-01-18", coverage: "زميلتي تتابع معهم" })).not.toHaveProperty("error");
  });
  it("refuses missing dates, past dates and no reason", () => {
    expect(ask({ from: "" })).toEqual({ error: "INVALID_DATES" });
    expect(ask({ from: "2026-12-20" })).toEqual({ error: "START_IN_PAST" });
    expect(ask({ reason: " " })).toEqual({ error: "REASON_REQUIRED" });
  });
  it("words what is booked during the leave", () => {
    expect(bookedText({ sessions: 1, interviews: 0 })).toBe("جلسة إشراف");
    expect(bookedText({ sessions: 2, interviews: 3 })).toBe("جلستا إشراف و3 مقابلات");
    expect(bookedText({ sessions: 0, interviews: 11 })).toBe("11 مقابلة");
    expect(bookedText({ sessions: 0, interviews: 0 })).toBe("");
  });
  it("closes the leave days only, and opens them when it ends early", () => {
    const leave = { from: "2027-01-03", until: "2027-01-10", setAt: "x" };
    expect(["2027-01-02", "2027-01-03", "2027-01-09", "2027-01-10"].map((d) => awayOn(leave, d))).toEqual([false, true, true, false]);
    expect(awayOn({ ...leave, endedAt: "x" }, "2027-01-05")).toBe(false);
    expect(leavePeriod(leave.from, leave.until)).toBe("من الأحد، 3 يناير 2027 حتى السبت، 9 يناير 2027");
  });
});
