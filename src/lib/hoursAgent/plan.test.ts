import { describe, expect, it } from "vitest";
import { auditHours, matchByRows, planSupervision, planWork, shouldLock, windowStart, type ExistingHour } from "./plan";
import type { TrackerActivity } from "@/lib/imports/traineeTracker";
import type { ImportedHour } from "@/lib/imports/supervisorWorkbook";

const today = "2026-12-27";
const options = { today, lockedMonths: new Set<string>(), addedBefore: new Set<string>() };
const work = (sourceRow: number, date: string, startTime: string, endTime: string, duration: number, activityType = "direct"): TrackerActivity =>
  ({ sourceMonth: 1, sourceRow, date, startTime, endTime, duration, activityType, setting: "", format: "", observedWithClient: "", description: "" });
const id = (row: { sourceRow: number }) => `row_${row.sourceRow}`;
const stored = (row: TrackerActivity, rowId = id(row), status = "approved"): ExistingHour => ({ ...row, id: rowId, status });
const kinds = (plan: { review: { kind: string }[] }) => plan.review.map((item) => item.kind);

it("works on the current and previous month, from December 2026", () => {
  expect(windowStart("2026-12-27")).toBe("2026-12-01");
  expect(windowStart("2027-01-05")).toBe("2026-12-01");
  expect(windowStart("2027-03-02")).toBe("2027-02-01");
});

describe("trainee tracker", () => {
  const a = work(10, "2026-12-20", "08:00", "10:00", 2);
  it("adds a clearly missing session once", () => {
    expect(planWork([a], [], id, options)).toEqual({ add: [a], review: [] });
    expect(planWork([a], [stored(a)], id, options)).toEqual({ add: [], review: [] });
  });
  it("recognises a session that moved to another row or was typed on the platform", () => {
    expect(planWork([a], [stored(a, "platform", "submitted")], id, options)).toEqual({ add: [], review: [] });
  });
  it("keeps doubtful sessions for review", () => {
    expect(kinds(planWork([a, work(11, a.date, "08:00", "10:00", 2)], [stored(a)], id, options))).toEqual(["repeat"]);
    expect(kinds(planWork([a, work(11, a.date, "08:00", "10:00", 2)], [], id, options))).toEqual(["repeat", "repeat"]);
    expect(kinds(planWork([work(11, a.date, "09:00", "11:00", 2)], [stored(a)], id, options))).toEqual(["overlap"]);
    expect(kinds(planWork([work(11, a.date, "08:00", "21:00", 13)], [], id, options))).toEqual(["long"]);
    expect(kinds(planWork([work(11, a.date, "08:00", "09:00", 3)], [], id, options))).toEqual(["mismatch"]);
    expect(kinds(planWork([a], [], id, { ...options, lockedMonths: new Set(["2026-12"]) }))).toEqual(["locked"]);
  });
  it("only reports older differences, and ignores future rows", () => {
    const plan = planWork([work(1, "2026-02-03", "08:00", "10:00", 2), work(2, "2026-12-30", "08:00", "10:00", 2)], [], id, options);
    expect(plan.add).toEqual([]);
    expect(plan.review).toMatchObject([{ kind: "older", hours: 2 }]);
  });
  it("does not bring back a session that was removed after the agent added it", () => {
    expect(planWork([a], [], id, { ...options, addedBefore: new Set([id(a)]) })).toEqual({ add: [], review: [] });
  });
  it("does not bring back a session the supervisor rejected", () => {
    expect(planWork([a], [stored(a, "platform", "rejected")], id, options)).toEqual({ add: [], review: [] });
  });
  it("accepts a session that runs past midnight", () => {
    const night = work(12, "2026-12-20", "23:00", "01:00", 2);
    expect(planWork([night], [], id, options).add).toEqual([night]);
  });
});

describe("supervisor workbook", () => {
  const s = (sourceRow: number, date: string, duration: number, format: "individual" | "group"): ImportedHour => ({ sourceMonth: 1, sourceRow, date, duration, format });
  const row = s(20, "2026-12-15", 1, "individual");
  const saved = (r: ImportedHour, rowId = id(r)): ExistingHour => ({ ...r, id: rowId, activityType: "supervision_indirect", status: "approved" });
  it("adds a missing session and skips one already there", () => {
    expect(planSupervision([row], [], id, options).add).toEqual([row]);
    expect(planSupervision([row], [saved(row, "platform")], id, options)).toEqual({ add: [], review: [] });
  });
  it("accepts an individual and a group session on the same day", () => {
    const group = s(21, row.date, 1, "group");
    expect(planSupervision([row, group], [saved(row)], id, options)).toEqual({ add: [group], review: [] });
  });
  it("reports a changed session and a second one on the same day", () => {
    expect(kinds(planSupervision([row], [saved({ ...row, duration: 2 })], id, options))).toEqual(["changed"]);
    expect(kinds(planSupervision([row], [saved({ ...row, duration: 2 }, "platform")], id, options))).toEqual(["same_day"]);
  });
});

it("audits repeated, very long and future hours in the system", () => {
  const a = work(1, "2026-10-19", "07:00", "12:00", 5);
  const rows = [stored(a, "a"), stored(a, "b"), stored(work(2, "2026-01-15", "05:00", "21:00", 16)), stored(work(3, "2026-12-30", "08:00", "09:00", 1))];
  expect(auditHours(rows, today).map((item) => [item.kind, item.hours])).toEqual([["long", 16], ["repeat", 5], ["future", 1]]);
});

it("counts partial overlaps in the system once per trainee", () => {
  const rows = [stored(work(1, "2026-10-19", "07:00", "12:00", 5)), stored(work(2, "2026-10-19", "11:00", "13:00", 2)), stored(work(3, "2026-10-19", "13:00", "14:00", 1))];
  expect(auditHours(rows, today)).toMatchObject([{ kind: "overlap", key: "overlaps_1" }]);
});

it("recognises a tracker without an email only by a clear match", () => {
  const rows = Array.from({ length: 25 }, (_, i) => work(i, `2026-11-${String(i + 1).padStart(2, "0")}`, "08:00", "10:00", 2));
  const own = rows.map((row) => stored(row));
  expect(matchByRows(rows, new Map([["T1", own], ["T2", own.slice(0, 5)]]))).toBe("T1");
  expect(matchByRows(rows, new Map([["T1", own], ["T2", own]]))).toBeNull();
  expect(matchByRows(rows.slice(0, 10), new Map([["T1", own]]))).toBeNull();
  expect(matchByRows(rows, new Map([["T1", own.slice(0, 10)]]))).toBeNull();
});

it("locks active people's files on 1 January and the rest a week later", () => {
  expect(shouldLock("2026-12-31", { active: true })).toBe(false);
  expect(shouldLock("2027-01-01", { active: true })).toBe(true);
  expect(shouldLock("2027-01-01", { active: false })).toBe(false);
  expect(shouldLock("2027-01-07", null)).toBe(false);
  expect(shouldLock("2027-01-08", null)).toBe(true);
});
