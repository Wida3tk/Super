import { expect, it } from "vitest";
import { formatClock, from12, hour12, isTime, periodOf } from "./clock";

it("converts every minute of the day to 12-hour parts and back", () => {
  for (let i = 0; i < 1440; i++) {
    const time = `${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`;
    expect(from12(hour12(time), i % 60, periodOf(time))).toBe(time);
  }
});
it("shows midnight and noon correctly", () => {
  expect(formatClock("00:05", "12")).toBe("12:05 ص");
  expect(formatClock("12:00", "12")).toBe("12:00 م");
  expect(formatClock("13:30", "12")).toBe("1:30 م");
  expect(formatClock("13:30", "24")).toBe("13:30");
  expect(formatClock(undefined, "12")).toBe("");
});
it("accepts only real HH:MM times", () => {
  expect(isTime("23:59")).toBe(true);
  for (const bad of ["24:00", "9:00", "12:60", "", null]) expect(isTime(bad)).toBe(false);
});
