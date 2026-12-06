import { describe, expect, it } from "vitest";
import { endTime, hoursUntil, overlaps, riyadhNow, slotTimes, startsAfterNow, validDate, validDuration, validMeetLink, validTime, withinBookingWindow } from "./model";

describe("supervision booking model", () => {
  it("validates dates, times and durations", () => {
    expect(validDate("2026-12-31")).toBe(true);
    expect(validDate("2026-02-30")).toBe(false);
    expect(validTime("09:30")).toBe(true);
    expect(validTime("24:00")).toBe(false);
    expect(validDuration(1.5)).toBe(true);
    expect(validDuration(3)).toBe(false);
    expect(validMeetLink("")).toBe(true);
    expect(validMeetLink("https://meet.google.com/abc")).toBe(true);
    expect(validMeetLink("javascript:alert(1)")).toBe(false);
  });

  it("builds back-to-back slots inside the range only", () => {
    expect(slotTimes("09:00", "12:00", 1)).toEqual(["09:00", "10:00", "11:00"]);
    expect(slotTimes("09:00", "10:15", 0.5)).toEqual(["09:00", "09:30"]);
    expect(slotTimes("23:00", "23:59", 1)).toEqual([]);
    expect(endTime("09:30", 1.5)).toBe("11:00");
  });

  it("detects overlapping sessions on the same day", () => {
    const a = { date: "2026-12-10", time: "10:00", duration: 1 };
    expect(overlaps(a, { date: "2026-12-10", time: "10:30", duration: 1 })).toBe(true);
    expect(overlaps(a, { date: "2026-12-10", time: "11:00", duration: 1 })).toBe(false);
    expect(overlaps(a, { date: "2026-12-11", time: "10:00", duration: 1 })).toBe(false);
  });

  it("uses Riyadh time", () => {
    const now = new Date("2026-12-06T21:30:00Z"); // 00:30 on the 7th in Riyadh
    expect(riyadhNow(now)).toEqual({ date: "2026-12-07", time: "00:30" });
    expect(startsAfterNow("2026-12-07", "00:20", now)).toBe(false);
    expect(startsAfterNow("2026-12-07", "01:00", now)).toBe(true);
    expect(hoursUntil("2026-12-07", "02:30", now)).toBe(2);
    expect(withinBookingWindow("2027-03-01", now)).toBe(true);
    expect(withinBookingWindow("2027-12-01", now)).toBe(false);
  });
});
