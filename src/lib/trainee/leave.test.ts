import { describe, expect, it } from "vitest";
import { arabicDay, leaveActive, leaveFromRequest, leaveUpcoming, returnReminderDue, riyadhToday, validateLeave, type TraineeLeave } from "./leave";

const leave = (p: Partial<TraineeLeave> = {}): TraineeLeave => ({ from: "2026-12-15", until: "2026-12-30", setAt: "2026-12-15T08:00:00Z", ...p });

describe("trainee leave", () => {
  it("is active from the start day until the day before return", () => {
    expect(leaveActive(leave(), "2026-12-14")).toBe(false);
    expect(leaveActive(leave(), "2026-12-15")).toBe(true);
    expect(leaveActive(leave(), "2026-12-29")).toBe(true);
    expect(leaveActive(leave(), "2026-12-30")).toBe(false);
    expect(leaveUpcoming(leave(), "2026-12-14")).toBe(true);
  });
  it("stops when the advisor ends it early", () => {
    expect(leaveActive(leave({ endedAt: "2026-12-20T09:00:00Z" }), "2026-12-21")).toBe(false);
    expect(leaveActive(null, "2026-12-21")).toBe(false);
  });
  it("reminds once, the day before return", () => {
    expect(returnReminderDue(leave(), "2026-12-28")).toBe(false);
    expect(returnReminderDue(leave(), "2026-12-29")).toBe(true);
    expect(returnReminderDue(leave({ reminderSentFor: "2026-12-30" }), "2026-12-29")).toBe(false);
    // The return date moved: a new reminder is due for the new date.
    expect(returnReminderDue(leave({ until: "2027-01-05", reminderSentFor: "2026-12-30" }), "2027-01-04")).toBe(true);
  });
  it("validates the dates", () => {
    expect(validateLeave({ until: "2026-12-30" }, "2026-12-15")).toEqual({ from: "2026-12-15", until: "2026-12-30" });
    expect(validateLeave({ from: "2026-12-10", until: "2026-12-30" }, "2026-12-15")).toEqual({ error: "START_IN_PAST" });
    expect(validateLeave({ until: "2026-12-15" }, "2026-12-15")).toEqual({ error: "RETURN_BEFORE_START" });
    expect(validateLeave({ until: "2028-12-15" }, "2026-12-15")).toEqual({ error: "TOO_LONG" });
    expect(validateLeave({ until: "2026-13-01" }, "2026-12-15")).toEqual({ error: "INVALID_DATES" });
  });
  it("uses the Riyadh date and Arabic day names", () => {
    expect(riyadhToday(new Date("2026-12-14T22:00:00Z"))).toBe("2026-12-15");
    expect(arabicDay("2026-12-30")).toBe("الأربعاء، 30 ديسمبر 2026");
  });
  it("turns an approved postponement into a leave with the same dates", () => {
    const request = { id: "R1", startDate: "2027-01-10", returnDate: "2027-01-25" };
    expect(leaveFromRequest(request, null, "2026-12-24", "now")).toEqual({ leave: { from: "2027-01-10", until: "2027-01-25", setAt: "now", requestId: "R1" }, announce: true });
    // Approved late: it runs from today. Approved after the return date: refused.
    expect(leaveFromRequest(request, null, "2027-01-12", "now")).toMatchObject({ leave: { from: "2027-01-12", until: "2027-01-25" } });
    expect(leaveFromRequest(request, null, "2027-01-25", "now")).toEqual({ error: "RETURN_BEFORE_START" });
    // The admin already recorded the same leave by hand: linked without a second email.
    const same = leave({ from: "2027-01-10", until: "2027-01-25" });
    expect(leaveFromRequest(request, same, "2026-12-24", "now")).toEqual({ leave: { ...same, requestId: "R1" }, announce: false });
    expect(leaveFromRequest(request, leave(), "2026-12-24", "now")).toEqual({ error: "LEAVE_EXISTS" });
    expect(leaveFromRequest(request, leave({ endedAt: "x" }), "2026-12-24", "now")).toMatchObject({ announce: true });
  });
});
