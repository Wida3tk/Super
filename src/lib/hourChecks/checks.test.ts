import { describe, expect, it } from "vitest";
import { auditHours, planSupervision, rowPrint } from "@/lib/hoursAgent/plan";
import { correctedFields, hourChecks, type CheckRow } from "./checks";

const work = (id: string, startTime: string, endTime: string, extra: Partial<CheckRow> = {}): CheckRow => {
  const at = (t: string) => Number(t.slice(0, 2)) + Number(t.slice(3)) / 60;
  return { id, date: "2026-10-05", startTime, endTime, duration: at(endTime) - at(startTime), activityType: "direct", status: "approved", ...extra };
};
const sup = (id: string, extra: Partial<CheckRow> = {}): CheckRow => ({ id, date: "2026-11-29", duration: 1, activityType: "supervision_indirect", format: "individual", status: "approved", ...extra });

describe("hourChecks", () => {
  it("asks about identical, overlapping and long sessions, and nothing else", () => {
    const checks = hourChecks([
      work("a", "08:00", "10:00"), work("b", "08:00", "10:00"),
      work("c", "08:00", "10:00", { date: "2026-10-06" }), work("d", "09:00", "11:00", { date: "2026-10-06" }), work("e", "11:00", "12:00", { date: "2026-10-06" }),
      work("f", "06:00", "22:00", { date: "2026-10-07" }),
      sup("g"), sup("h"), sup("i", { format: "group" }), sup("j", { date: "2026-11-30" }), sup("k", { date: "2026-11-30", status: "rejected" }),
    ]);
    expect(checks.map((c) => [c.kind, c.date, c.rows.map((r) => r.id).join("")])).toEqual([
      ["repeat", "2026-11-29", "gh"], ["long", "2026-10-07", "f"], ["overlap", "2026-10-06", "cd"], ["repeat", "2026-10-05", "ab"],
    ]);
  });
  it("does not ask again about confirmed rows until one changes", () => {
    const rows = [sup("g"), sup("h")];
    const confirmed = [rows.map(rowPrint)];
    expect(hourChecks(rows, confirmed)).toEqual([]);
    expect(auditHours(rows, "2026-12-29", confirmed)).toEqual([]);
    expect(auditHours(rows, "2026-12-29")).toHaveLength(1);
    expect(hourChecks([...rows, sup("x")], confirmed)[0].rows).toHaveLength(3);
  });
  it("asks only about the new overlap after an earlier pair was confirmed", () => {
    const a = work("a", "08:00", "10:00"), b = work("b", "09:00", "11:00"), c = work("c", "10:30", "12:00");
    expect(hourChecks([a, b, c], [[a, b].map(rowPrint)])[0].rows.map((r) => r.id)).toEqual(["b", "c"]);
  });
});

describe("correctedFields", () => {
  it("takes the duration of work from its times", () => {
    expect(correctedFields(work("a", "05:00", "21:00"), { date: "2026-10-05", startTime: "17:00", endTime: "21:30" }, "2026-12-29"))
      .toEqual({ date: "2026-10-05", month: "2026-10", startTime: "17:00", endTime: "21:30", duration: 4.5 });
  });
  it("refuses future dates, long durations and unknown formats", () => {
    expect(correctedFields(sup("a"), { date: "2026-12-30", duration: 1, format: "group" }, "2026-12-29")).toBeNull();
    expect(correctedFields(sup("a"), { date: "2026-12-01", duration: 13, format: "group" }, "2026-12-29")).toBeNull();
    expect(correctedFields(sup("a"), { date: "2026-12-01", duration: 1, format: "x" }, "2026-12-29")).toBeNull();
    expect(correctedFields(work("a", "05:00", "21:00"), { date: "2026-10-05", startTime: "05:00", endTime: "21:00" }, "2026-12-29")).toBeNull();
  });
});

it("the agent does not report a session the supervisor already corrected", () => {
  const row = { date: "2026-12-10", duration: 1, format: "individual" } as never;
  const options = { today: "2026-12-29", lockedMonths: new Set<string>(), addedBefore: new Set<string>() };
  const stored = { ...sup("known"), date: "2026-12-11" };
  expect(planSupervision([row], [stored], () => "known", options).review).toHaveLength(1);
  expect(planSupervision([row], [{ ...stored, answered: true }], () => "known", options)).toEqual({ add: [], review: [] });
});
