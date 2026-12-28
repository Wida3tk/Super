import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ trainee: null as Record<string, unknown> | null, sets: [] as { path: string; data: Record<string, unknown> }[], created: [] as unknown[] }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/serverAuth", () => ({ requireAdmin: async () => ({ uid: "admin", email: "admin@example.test" }) }));
vi.mock("@/lib/fieldwork/syncTotals", () => ({ syncTraineeFieldworkTotals: async () => ({}) }));
vi.mock("@/lib/email/emailService", () => ({ sendTraineeInvitationEmail: vi.fn() }));
vi.mock("@/lib/imports/priorSafeBatch", () => ({ priorSafeImportBatch: () => ({ create: (_ref: unknown, data: unknown) => mocks.created.push(data), commit: async () => {} }) }));
vi.mock("@/lib/firebase/admin", () => ({
  adminAuth: { getUserByEmail: async () => ({ uid: "u" }), setCustomUserClaims: async () => {} },
  adminDb: {
    collection: (name: string) => {
      const doc = (id = "new") => ({ id, get: async () => ({ exists: !!mocks.trainee, data: () => mocks.trainee }), set: async (data: Record<string, unknown>) => { mocks.sets.push({ path: `${name}/${id}`, data }); } });
      const docs = name === "supervisors" ? [{ id: "s", data: () => ({ name: "Supervisor", email: "s@example.test", isActive: true }) }]
        : name === "trainees" && mocks.trainee ? [{ id: "t", data: () => mocks.trainee }] : [];
      const query = { limit: () => query, get: async () => ({ size: docs.length, docs }) };
      return { doc, where: () => query, get: query.get, add: async () => {} };
    },
    getAll: async (...refs: unknown[]) => refs.map(() => ({ exists: false })),
  },
}));
import { POST } from "./route";

const submit = () => POST(new Request("https://test", { method: "POST", body: JSON.stringify({
  supervisorEmail: "s@example.test", supervisorName: "Supervisor", createSupervisor: false, sendInvitations: false, dryRun: false,
  trainees: [{ info: { name: "Trainee", email: "t@example.test", supervisionStartDate: "2026-01-01" }, supervisorSummary: { license: "QBA", totalSupervision: 0 },
    activities: [{ sourceMonth: 1, sourceRow: 10, date: "2026-12-01", startTime: "07:00", endTime: "09:00", duration: 2, activityType: "direct" }] }],
}) }) as never);
const written = () => Object.assign({}, ...mocks.sets.filter((item) => item.path.startsWith("trainees/")).map((item) => item.data));
beforeEach(() => { mocks.sets = []; mocks.created = []; });

it.each(["completed", "approved_pause", "platform_suspension"])("adds hours without changing a trainee in %s", async (lifecycleStage) => {
  mocks.trainee = { currentSupervisorId: "s", lifecycleStage, license: "QBA", requiredHours: 1500, supervisionTargetHours: 75, accountStatus: "invited" };
  expect((await submit()).status).toBe(200);
  expect(mocks.created).toHaveLength(1);
  for (const key of ["status", "lifecycleStage", "lifecycleStageChangedAt", "serviceAccessEnabled", "onboardingStage", "assignmentStatus", "requiredHours", "supervisionTargetHours"]) expect(written()).not.toHaveProperty(key);
  expect(written().accountStatus).toBe("invited");
  expect(mocks.sets.some((item) => item.path.startsWith("assignments/"))).toBe(false);
});

it("still activates and assigns a trainee imported for the first time", async () => {
  mocks.trainee = null;
  expect((await submit()).status).toBe(200);
  expect(written()).toMatchObject({ status: "active", lifecycleStage: "active_service", currentSupervisorId: "s", requiredHours: 2000, supervisionTargetHours: 100, accountStatus: "prepared" });
  expect(mocks.sets.some((item) => item.path === "assignments/legacy_new_s")).toBe(true);
});
