import { describe, expect, it } from "vitest";
import { hoursReport } from "./hoursReport";

const row = (over: Record<string, unknown>) => ({ traineeId: "T1", supervisorId: "S1", date: "2026-11-05", month: "2026-11", duration: 1, format: "individual", status: "approved", activityType: "supervision_indirect", ...over });
const session = (over: Record<string, unknown>) => ({ id: "s1", supervisorId: "S1", type: "group", duration: 1.5, month: "2026-11", date: "2026-11-02", traineeIds: ["T1", "T2"], ...over });
const base = {
  month: "2026-11",
  supervisors: [{ id: "S1", name: "هند" }, { id: "S2", name: "سارة" }, { id: "S3", name: "موقوفة", isActive: false }, { id: "S4", name: "مستشار", accountType: "consultant" }, { id: "S5", name: "تجربة", isDemo: true }],
  trainees: [{ id: "T1", name: "متدرب 1" }, { id: "T2", name: "متدرب 2" }],
  sessions: [], rows: [],
};

describe("hoursReport", () => {
  it("counts a group session once for the supervisor and in full for every trainee", () => {
    const report = hoursReport({ ...base, sessions: [session({})], rows: [row({})] });
    expect(report.supervisors).toEqual([{
      name: "هند", payable: 2.5, pending: 0, disputed: 0, total: 2.5, sessions: 2, individual: 1, group: 1.5,
      trainees: [{ name: "متدرب 1", individual: 1, group: 1.5 }, { name: "متدرب 2", individual: 0, group: 1.5 }],
    }]);
    expect(report.withoutHours).toEqual(["سارة"]);
  });

  it("keeps every attendee of an imported group session, each once", () => {
    const report = hoursReport({ ...base, rows: [row({ format: "group" }), row({ format: "group" }), row({ format: "group", traineeId: "T2" })] });
    expect(report.supervisors[0]).toMatchObject({ group: 1, sessions: 1, trainees: [{ name: "متدرب 1", group: 1 }, { name: "متدرب 2", group: 1 }] });
  });

  it("leaves out deleted sessions, demo supervisors and other months", () => {
    const report = hoursReport({ ...base, sessions: [session({ deleted: true }), session({ id: "s2", supervisorId: "S5" }), session({ id: "s3", month: "2026-10" })] });
    expect(report.supervisors).toEqual([]);
  });

  it("counts real trainees by stage, and those who completed in the month", () => {
    const report = hoursReport({ ...base, trainees: [
      { id: "T1", lifecycleStage: "completed", lifecycleStageChangedAt: "2026-11-09T08:00:00Z" },
      { id: "T2", lifecycleStage: "completed", lifecycleStageChangedAt: "2026-10-30T08:00:00Z" },
      { id: "T3", status: "active" }, { id: "T4", status: "active", isDemo: true },
    ] });
    expect(report.completedInMonth).toBe(1);
    expect(report.stages.filter((stage) => stage.count)).toEqual([
      { key: "active_service", label: "البدء والاستمرار", count: 1 }, { key: "completed", label: "الإنهاء والإكمال", count: 2 },
    ]);
  });

  it("returns names and hours only, never ids", () => {
    const text = JSON.stringify(hoursReport({ ...base, sessions: [session({ traineeIds: ["T1", "T9"] })] }));
    expect(text).not.toMatch(/"(S1|T1|T9|s1)"/);
    expect(text).toContain('{"name":null,"individual":0,"group":1.5}');
  });
});
