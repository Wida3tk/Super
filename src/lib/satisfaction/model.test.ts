import { describe, expect, it } from "vitest";
import { averages, openSurveys, QUESTIONS, startedInTime, supervisorForMonth, validateAnswer } from "./model";

describe("when the survey is asked for", () => {
  it("opens on the 25th and becomes required when the month ends", () => {
    expect(openSurveys("2026-12-24")).toEqual([]);
    expect(openSurveys("2026-12-25")).toEqual([{ month: "2026-12", required: false }]);
    expect(openSurveys("2027-01-01")).toEqual([{ month: "2026-12", required: true }]);
    expect(openSurveys("2027-01-25")).toEqual([{ month: "2026-12", required: true }, { month: "2027-01", required: false }]);
  });
  it("skips people who started at the very end of the month or later", () => {
    expect(startedInTime("2026-12-10T08:00:00Z", "2026-12")).toBe(true);
    expect(startedInTime("2026-12-28", "2026-12")).toBe(false);
    expect(startedInTime("2027-01-02", "2026-12")).toBe(false);
    expect(startedInTime(undefined, "2026-12")).toBe(true);
  });
});

it("rates the supervisor who was in charge that month", () => {
  const moved = [{ supervisorId: "new", startDate: "2027-01-03" }, { supervisorId: "old", startDate: "2026-06-01" }];
  expect(supervisorForMonth("new", moved, "2026-12")).toBe("old");
  expect(supervisorForMonth("new", moved, "2027-01")).toBe("new");
  expect(supervisorForMonth("new", [], "2026-12")).toBe("new");
});

it("needs every question answered with a whole score from 1 to 5", () => {
  const scores = Object.fromEntries(QUESTIONS.trainee.map((q) => [q.key, 4]));
  expect(validateAnswer("trainee", { scores, comment: " شكرًا " })).toEqual({ scores, comment: "شكرًا" });
  for (const bad of [{ ...scores, overall: 6 }, { ...scores, overall: 0 }, { ...scores, overall: 3.5 }, { ...scores, overall: "4" }, {}, null])
    expect(validateAnswer("trainee", { scores: bad })).toBeNull();
  expect(validateAnswer("supervisor", { scores })).toBeNull();
});

it("averages each question and all of them", () => {
  const of = (n: number) => ({ scores: Object.fromEntries(QUESTIONS.supervisor.map((q) => [q.key, n])) });
  expect(averages("supervisor", [of(2), of(4)])).toMatchObject({ all: 3, by: { overall: 3 } });
  expect(averages("supervisor", [])).toBeNull();
});
