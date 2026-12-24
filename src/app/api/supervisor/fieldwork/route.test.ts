import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { MONTH_LOCKED_MESSAGE } from "@/lib/supervision/monthLock";

const state = vi.hoisted(() => ({ row: {} as any, locked: false, updates: [] as any[], sync: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/serverAuth", () => ({ getAuthenticatedSupervisor: async () => ({ id: "s" }) }));
vi.mock("@/lib/fieldwork/syncTotals", () => ({ syncTraineeFieldworkTotals: state.sync }));
vi.mock("@/lib/firebase/admin", () => ({ adminDb: {
  collection: (name: string) => ({ doc: (id: string) => ({ path: `${name}/${id}` }) }),
  runTransaction: async (run: any) => run({
    get: async (ref: { path: string }) => ({ data: () => ref.path === "monthlyApprovals/t_2026-09" ? { locked: state.locked } : ref.path.startsWith("fieldworkActivities/") ? state.row : undefined }),
    update: (_: unknown, data: any) => state.updates.push(data),
  }),
} }));
import { PATCH } from "./route";

const review = (extra = {}) => PATCH(new NextRequest("https://test/api/supervisor/fieldwork", { method: "PATCH", body: JSON.stringify({ id: "a", action: "approve", ...extra }) }));
beforeEach(() => { state.row = { supervisorId: "s", traineeId: "t", month: "2026-09", status: "submitted" }; state.locked = false; state.updates = []; state.sync.mockClear(); });

it("approves hours in an open month and refreshes the totals", async () => {
  expect((await review()).status).toBe(200);
  expect(state.updates[0]).toMatchObject({ status: "approved", reviewedBy: "s" });
  expect(state.sync).toHaveBeenCalledWith("t");
});
it("changes nothing in a locked month and says why", async () => {
  state.locked = true;
  const response = await review();
  expect(response.status).toBe(409);
  expect((await response.json()).error).toBe(MONTH_LOCKED_MESSAGE);
  expect(state.updates).toEqual([]);
  expect(state.sync).not.toHaveBeenCalled();
});
it("refuses another supervisor's hours", async () => {
  state.row.supervisorId = "other";
  expect((await review()).status).toBe(403);
});
it("refuses hours the trainee changed after the supervisor's page loaded", async () => {
  state.row.updatedAt = "v2";
  const response = await review({ updatedAt: "v1" });
  expect(response.status).toBe(409);
  expect((await response.json()).error).toBe("ENTRY_CHANGED");
  expect(state.updates).toEqual([]);
  expect((await review({ updatedAt: "v2" })).status).toBe(200);
});
