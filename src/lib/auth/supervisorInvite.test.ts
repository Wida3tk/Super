import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  emails: [] as Array<Record<string, unknown>>,
  claims: {} as Record<string, unknown>,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/email/emailService", () => ({
  sendSupervisorInvitationEmail: async (data: Record<string, unknown>) => { state.emails.push(data); },
  sendTraineeActivationEmail: async (data: Record<string, unknown>) => { state.emails.push({ trainee: true, ...data }); },
}));
vi.mock("@/lib/firebase/admin", () => ({
  adminAuth: {
    getUserByEmail: async () => ({ uid: "uid-1" }),
    getUser: async () => ({ uid: "uid-1", customClaims: state.claims }),
    createUser: async () => ({ uid: "uid-1" }),
    setCustomUserClaims: async (_uid: string, claims: Record<string, unknown>) => { state.claims = claims; },
    generatePasswordResetLink: async () => "https://auth.example/reset?mode=resetPassword&oobCode=CODE123",
  },
  adminDb: {
    collection: (name: string) => ({
      doc: (id: string) => ({ update: async (data: Record<string, unknown>) => { state.docs.set(`${name}/${id}`, { ...state.docs.get(`${name}/${id}`), ...data }); } }),
      where: (field: string, _op: string, value: unknown) => ({
        where: () => ({ count: () => ({ get: async () => ({ data: () => ({ count: 3 }) }) }) }),
        limit: () => ({ get: async () => ({ docs: [...state.docs.entries()].filter(([k, d]) => k.startsWith(`${name}/`) && d[field] === value).map(([, d]) => ({ data: () => d })) }) }),
      }),
    }),
  },
}));
import { activationLink, inviteSupervisor, inviteTrainee } from "./supervisorInvite";

beforeEach(() => { state.docs.clear(); state.emails = []; state.claims = {}; });

it("emails a 14-day activation link and stores only its hash", async () => {
  state.docs.set("supervisors/S1", { email: "sup@example.test" });
  await inviteSupervisor({ id: "S1", name: "مشرف", email: "Sup@Example.test" });
  const email = state.emails[0];
  expect(email).toMatchObject({ email: "sup@example.test", traineeCount: 3 });
  const token = new URL(String(email.activationLink)).searchParams.get("t")!;
  const stored = state.docs.get("supervisors/S1")!;
  expect(stored).toMatchObject({ isActive: true, accountStatus: "invited", authUid: "uid-1" });
  expect(JSON.stringify(stored)).not.toContain(token);
  expect(Date.parse(String(stored.inviteExpiresAt)) - Date.now()).toBeGreaterThan(13 * 86400000);
  expect(state.claims).toMatchObject({ role: "supervisor", supervisorId: "S1" });

  expect(await activationLink(token)).toMatch(/\/ar\/setup-password\?oobCode=CODE123$/);
  expect(await activationLink("x".repeat(43))).toBeNull();
  state.docs.set("supervisors/S1", { ...stored, inviteExpiresAt: "2000-01-01T00:00:00.000Z" });
  expect(await activationLink(token)).toBeNull();
});

it("refuses an email that belongs to another role", async () => {
  state.claims = { role: "trainee", traineeId: "T1" };
  await expect(inviteSupervisor({ id: "S2", email: "t@example.test" })).rejects.toThrow("EMAIL_ROLE_CONFLICT");
  expect(state.emails).toHaveLength(0);
});

it("invites a trainee with the trainee guide and a trainee claim", async () => {
  state.docs.set("trainees/T1", { email: "tr@example.test" });
  await inviteTrainee({ id: "T1", name: "متدرب", email: "tr@example.test", currentSupervisorId: null });
  expect(state.emails[0]).toMatchObject({ trainee: true, email: "tr@example.test", supervisorName: "" });
  expect(String(state.emails[0].guideLink)).toMatch(/\/ar\/trainee-guide$/);
  expect(state.claims).toMatchObject({ role: "trainee", traineeId: "T1" });
  const stored = state.docs.get("trainees/T1")!;
  expect(stored).toMatchObject({ accountStatus: "invited" });
  expect(stored.isActive).toBeUndefined();
  const token = new URL(String(state.emails[0].activationLink)).searchParams.get("t")!;
  expect(await activationLink(token)).toMatch(/setup-password\?oobCode=CODE123$/);
});
