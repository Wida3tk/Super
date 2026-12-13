import { describe, expect, it } from "vitest";
import { cleanWeekdays, datesInRange, MAX_RANGE_DAYS } from "./dateRange";

describe("datesInRange", () => {
  it("returns a single day when no end date is given", () => {
    expect(datesInRange("2026-12-14", "")).toEqual(["2026-12-14"]);
    expect(datesInRange("2026-12-14", undefined)).toEqual(["2026-12-14"]);
  });
  it("covers the whole range inclusively", () => {
    expect(datesInRange("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });
  it("keeps only the chosen weekdays", () => {
    // 2026-12-13 is a Sunday.
    expect(datesInRange("2026-12-13", "2026-12-26", [0, 2])).toEqual(["2026-12-13", "2026-12-15", "2026-12-20", "2026-12-22"]);
  });
  it("rejects bad or too long ranges", () => {
    expect(datesInRange("2026-12-15", "2026-12-14")).toBeNull();
    expect(datesInRange("2026-02-30", "")).toBeNull();
    expect(datesInRange("2026-01-01", "2026-12-31")).toBeNull();
    const end = new Date(Date.parse("2026-01-01T00:00:00Z") + (MAX_RANGE_DAYS - 1) * 86400000).toISOString().slice(0, 10);
    expect(datesInRange("2026-01-01", end)).toHaveLength(MAX_RANGE_DAYS);
  });
  it("cleans weekday input", () => {
    expect(cleanWeekdays(["3", 1, 9, -1, 1, "x"])).toEqual([1, 3]);
    expect(cleanWeekdays("1")).toEqual([]);
  });
});
