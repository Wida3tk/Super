import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({ docs: {} as Record<string, any>, sync: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/serverAuth", () => ({
  getAuthenticatedTrainee: async () => ({ id: "t", fieldworkStartDate: "2026-01-01", courseworkStartDate: "2026-01-01" }),
  hasActiveTraineeService: () => true,
}));
vi.mock("@/lib/supervision/activityLedger", () => ({ getTraineeActivityLedger: async () => [] }));
vi.mock("@/lib/firebase/admin", () => {
  const query = (name: string, filters: [string, unknown][]): any => ({ filters, name, where: (f: string, _: string, v: unknown) => query(name, [...filters, [f, v]]), limit: () => query(name, filters) });
  const collection = (name: string) => ({ ...query(name, []), doc: (id: string) => ({ id, path: `${name}/${id}` }) });
  return { adminDb: { collection, runTransaction: async (run: any) => run({
    get: async (ref: any) => ref.path
      ? { data: () => mock.docs[ref.path] }
      : { docs: Object.entries(mock.docs).filter(([path, row]) => path.startsWith(`${ref.name}/`) && ref.filters.every(([f, v]: any) => row[f] === v)).map(([path, row]) => ({ id: path.split("/")[1], data: () => row })) },
    update: (ref: any, data: any) => { mock.docs[ref.path] = { ...mock.docs[ref.path], ...data }; },
    set: (ref: any, data: any) => { mock.docs[ref.path] = data; },
    delete: (ref: any) => { delete mock.docs[ref.path]; },
  }) } };
});
import { DELETE, PATCH } from "./route";

const send = (handler: any, body: any) => handler(new Request("https://test/api/trainee/activities", { method: "POST", body: JSON.stringify(body) }));
const edit = (extra = {}) => send(PATCH, { id: "a", action: "update", date: "2026-09-11", startTime: "13:00", endTime: "15:30", activityType: "direct", activityCategory: "assessment", description: "x", ...extra });
const row = () => mock.docs["fieldworkActivities/a"];
beforeEach(() => {
  mock.docs = { "fieldworkActivities/a": { traineeId: "t", supervisorId: "s", activityType: "direct", status: "submitted", date: "2026-09-10", month: "2026-09", startTime: "09:00", endTime: "10:00", duration: 1 } };
});

describe("correcting own hours", () => {
  it("changes hours still waiting for approval", async () => {
    expect((await edit()).status).toBe(200);
    expect(row()).toMatchObject({ date: "2026-09-11", duration: 2.5, status: "submitted", supervisorId: "s" });
  });
  it("keeps a draft as a draft only when asked, and never turns sent hours into a draft", async () => {
    await edit({ saveAsDraft: true });
    expect(row().status).toBe("submitted");
    row().status = "draft";
    await edit({ saveAsDraft: true });
    expect(row().status).toBe("draft");
    await edit();
    expect(row().status).toBe("submitted");
  });
  it("refuses overlapping, backwards and malformed times", async () => {
    mock.docs["fieldworkActivities/b"] = { traineeId: "t", date: "2026-09-11", startTime: "15:00", endTime: "16:00", status: "approved" };
    expect((await edit()).status).toBe(409);
    expect((await edit({ startTime: "15:30", endTime: "13:00" })).status).toBe(400);
    expect((await edit({ startTime: "1:00", endTime: "14:00" })).status).toBe(400);
  });
  it("refuses to move hours into a locked month", async () => {
    mock.docs["monthlyApprovals/t_2026-08"] = { locked: true };
    expect((await edit({ date: "2026-08-11" })).status).toBe(409);
    expect(row().month).toBe("2026-09");
  });
});

describe("deleting own hours", () => {
  it("removes them and keeps a copy", async () => {
    expect((await send(DELETE, { id: "a" })).status).toBe(200);
    expect(row()).toBeUndefined();
    expect(mock.docs["deletedFieldworkActivities/a"]).toMatchObject({ duration: 1, deletedBy: "t" });
  });
  it("refuses in a locked month", async () => {
    mock.docs["monthlyApprovals/t_2026-09"] = { locked: true };
    expect((await send(DELETE, { id: "a" })).status).toBe(409);
    expect(row()).toBeDefined();
  });
});

it.each([
  ["approved", { status: "approved" }], ["rejected", { status: "rejected" }], ["another trainee's", { traineeId: "other" }],
  ["a supervisor session", { activityType: "supervision_direct" }], ["linked to a session", { sessionId: "x" }], ["prior credit", { priorCreditId: "p" }],
])("never edits or deletes hours that are %s", async (_, change) => {
  Object.assign(row(), change);
  const before = { ...row() };
  expect((await edit()).status).toBe(403);
  expect((await send(DELETE, { id: "a" })).status).toBe(403);
  expect(row()).toEqual(before);
});
