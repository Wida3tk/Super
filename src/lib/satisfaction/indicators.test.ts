import { describe, expect, it } from "vitest";
import { compact, daysText, indicators, median, parseTargets, replyWaits, riyadhMonth, type ActivityRow, type IndicatorData } from "./indicators";
import { monthsUpTo, satisfiedShare } from "./model";

const row = (over: Partial<ActivityRow>): ActivityRow => ({
  traineeId: "t1", supervisorId: "s1", month: "2027-01", type: "direct", hours: 2, status: "approved",
  createdAt: "2027-01-10T08:00:00.000Z", reviewedAt: "2027-01-12T08:00:00.000Z", imported: false, ...over,
});
const data = (over: Partial<IndicatorData>): IndicatorData => ({ activities: [], messages: [], approvals: [], sessions: [], ...over });
const read = (d: IndicatorData, supervisor?: string) => Object.fromEntries(indicators(d, ["2026-12", "2027-01"], supervisor).map((i) => [i.key, i.points[1]]));

describe("observed indicators", () => {
  const d = data({
    activities: [
      row({}), row({ type: "supervision_indirect", hours: 3, imported: true }),
      row({ traineeId: "t2", supervisorId: "s2", reviewedAt: "2027-01-14T08:00:00.000Z" }),
      row({ traineeId: "t3", status: "submitted", reviewedAt: "" }),
    ],
    approvals: [{ traineeId: "t1", month: "2027-01" }, { traineeId: "t9", month: "2027-01" }],
    sessions: [{ supervisorId: "s1", month: "2027-01", absence: false }, { supervisorId: "s1", month: "2027-01", absence: true }],
  });
  it("counts only approved hours and only months with data", () => {
    const all = read(d);
    expect(all.hours).toMatchObject({ value: 1.5, note: "3 ساعة إشراف، 2 متدرب" });
    expect(all.coverage).toMatchObject({ value: 50, note: "1 من 2 متدرب" });
    expect(all.approval.value).toBe(50);
    expect(all.absence.value).toBe(50);
    expect(indicators(d, ["2026-12", "2027-01"]).every((i) => i.points[0].value === null)).toBe(true);
  });
  it("measures review time on what trainees entered, and reports what still waits", () => {
    expect(read(d).review).toMatchObject({ value: 3, text: "3 أيام", note: "1 سجل بانتظار المراجعة" });
  });
  it("gives the same numbers after adding up imported rows", () => {
    const more = { ...d, activities: [...d.activities, row({ type: "supervision_indirect", hours: 1, imported: true }), row({ imported: true })] };
    const small = compact(more.activities);
    expect(small).toHaveLength(5);
    expect(read({ ...more, activities: small })).toEqual(read(more));
  });
  it("narrows everything to one supervisor", () => {
    const one = read(d, "s2");
    expect(one.coverage.value).toBe(0);
    expect(one.review.value).toBe(4);
    expect(one.absence.value).toBeNull();
  });
});

it("times a reply from the first unanswered message", () => {
  const say = (at: string, fromTrainee: boolean) => ({ conversation: "c", supervisorId: "s1", at: `2027-01-05T${at}:00.000Z`, fromTrainee });
  expect(replyWaits([say("10:00", false), say("12:00", true), say("08:00", true), say("09:00", true), say("13:00", true)]).map((w) => w.hours)).toEqual([2, null]);
  expect(replyWaits([say("08:00", false)])).toEqual([]);
});

it("reads targets, leaving empty ones out and refusing bad numbers", () => {
  expect(parseTargets({ satisfaction: "4", reply: "", review: 3 })).toEqual({ satisfaction: 4, review: 3 });
  for (const bad of [null, { satisfaction: 6 }, { coverage: -1 }, { reply: "x" }, { hours: [3] }]) expect(parseTargets(bad)).toBeNull();
});

it("handles small helpers", () => {
  expect(riyadhMonth("2026-12-31T21:30:00.000Z")).toBe("2027-01");
  expect(riyadhMonth("")).toBe("");
  expect([median([]), median([5, 1, 3]), median([1, 4])]).toEqual([null, 3, 2.5]);
  expect([daysText(0.5), daysText(1), daysText(2.4)]).toEqual(["12 ساعة", "يوم", "2.4 يوم"]);
  expect(monthsUpTo("2027-01", 3)).toEqual(["2026-11", "2026-12", "2027-01"]);
  expect(monthsUpTo("2027-01", 6, "2026-12")).toEqual(["2026-12", "2027-01"]);
  expect(satisfiedShare([{ scores: { a: 5 } }, { scores: { a: 3 } }], "a")).toBe(50);
});
