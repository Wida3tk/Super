import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ collection: vi.fn() }));
vi.mock("@/lib/firebase/admin", () => ({ adminDb: { collection: mocks.collection } }));
import { GET } from "./route";

const secret = "test-hours-report-secret";
const call = (month: string, token?: string) => GET(new NextRequest(`https://example.test/api/reports/supervisor-hours?month=${month}`, { headers: token ? { authorization: `Bearer ${token}` } : {} }));

beforeEach(() => {
  vi.stubEnv("HOURS_REPORT_SECRET", secret);
  const query = { where: () => query, select: () => query, get: async () => ({ docs: [] }) };
  mocks.collection.mockReset().mockReturnValue(query);
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/reports/supervisor-hours", () => {
  it("refuses a missing or wrong secret, and everyone when none is configured", async () => {
    expect((await call("2026-11")).status).toBe(401);
    expect((await call("2026-11", "wrong-hours-report-secre")).status).toBe(401);
    vi.stubEnv("HOURS_REPORT_SECRET", "");
    expect((await call("2026-11", secret)).status).toBe(401);
    expect(mocks.collection).not.toHaveBeenCalled();
  });

  it("refuses an invalid month and answers a valid one uncached", async () => {
    expect((await call("2026-13", secret)).status).toBe(400);
    const response = await call("2026-11", secret);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ month: "2026-11", supervisors: [], withoutHours: [], completedInMonth: 0 });
  });

  it("hides the reason when the store fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.collection.mockImplementation(() => { throw new Error("db password"); });
    const response = await call("2026-11", secret);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("password");
  });
});
