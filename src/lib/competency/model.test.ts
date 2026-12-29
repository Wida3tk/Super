import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DOCUMENT_TEMPLATES, INTERVIEW_ITEM_COUNT, SKILLS, isCandidateAssessment, addMonths, afterInterview, alertsOf, applyReview, boardStage, credentialValid, secondSignDay,
  daysLeft, deadlineOf, isExpired, readiness, reachedInterview, requiredDocuments, workingDaysSince, type Assessment,
} from "./model";

const base = (over: Partial<Assessment> = {}): Assessment => ({
  id: "a1", name: "متدرب", email: "c@example.test", track: "new", stage: "upload", paidAt: "2026-11-01", evaluatorId: "S1", ...over,
});
const allUploaded = () => Object.fromEntries(SKILLS.new.map((d) => [d.key, { status: "uploaded" as const, fileId: "f", sheetId: d.sheet ? "s" : undefined }]));
const intake = { agreed: true, nameAr: "اسم", nameEn: "Name", phone: "05", employment: "full_time" as const };
const docs = { cert40: { fileId: "x", fileName: "c", uploadedAt: "" }, consentFamily: { fileId: "x", fileName: "f", uploadedAt: "" }, consentCenter: { fileId: "x", fileName: "m", uploadedAt: "" } };

describe("forms", () => {
  it("has 12 skills per track and 25 interview items", () => {
    expect(SKILLS.new).toHaveLength(12);
    expect(SKILLS.renewal).toHaveLength(12);
    expect(INTERVIEW_ITEM_COUNT).toBe(25);
  });
  it("asks for the center letter only from employed candidates", () => {
    expect(requiredDocuments({ intake: { employment: "seeking" } }).map((d) => d.key)).toEqual(["cert40", "consentFamily"]);
    expect(requiredDocuments({ intake: { employment: "part_time" } }).map((d) => d.key)).toContain("consentCenter");
  });
});

describe("deadline", () => {
  it("runs 3 months from the payment date, clamping month ends", () => {
    expect(deadlineOf({ paidAt: "2026-11-01" })).toBe("2027-02-01");
    expect(addMonths("2026-11-30", 3)).toBe("2027-02-28");
    expect(daysLeft({ paidAt: "2026-11-01" }, "2027-01-31")).toBe(1);
  });
  it("expires open work only, never a pass waiting for signatures", () => {
    expect(isExpired(base({ stage: "upload" }), "2027-02-02")).toBe(true);
    expect(isExpired(base({ stage: "sign" }), "2027-02-02")).toBe(false);
    expect(boardStage(base({ stage: "fix" }), "2027-03-01")).toBe("closed");
  });
});

describe("submission and review", () => {
  it("needs intake, documents, and every skill with its data sheet", () => {
    expect(readiness(base()).canSubmit).toBe(false);
    const skills = allUploaded();
    expect(readiness(base({ intake, documents: docs, skills })).canSubmit).toBe(true);
    delete (skills.abc as { sheetId?: string }).sheetId;
    expect(readiness(base({ intake, documents: docs, skills })).pending).toEqual(["abc"]);
  });
  it("in a fix round asks only for the returned skills", () => {
    const skills = Object.fromEntries(SKILLS.new.map((d) => [d.key, { status: d.key === "mo" ? "fix" as const : "ok" as const, fileId: "f", sheetId: "s" }]));
    expect(readiness(base({ stage: "fix", intake, documents: docs, skills })).pending).toEqual(["mo"]);
  });
  it("requires a decision and a note for each returned skill", () => {
    const skills = Object.fromEntries(SKILLS.new.map((d) => [d.key, { status: "submitted" as const, fileId: "f" }]));
    const a = base({ stage: "review", skills });
    expect(applyReview(a, {}, "t")).toMatchObject({ error: "REVIEW_INCOMPLETE" });
    const all = Object.fromEntries(SKILLS.new.map((d) => [d.key, { ok: true }]));
    expect(applyReview(a, { ...all, mo: { ok: false } }, "t")).toMatchObject({ error: "NOTE_REQUIRED" });
    expect(applyReview(a, { ...all, mo: { ok: false, note: "أعد التصوير" } }, "t")).toMatchObject({ stage: "fix" });
    expect(applyReview(a, all, "t")).toMatchObject({ stage: "interview" });
  });
});

describe("interviews and credit", () => {
  it("allows 2 attempts; a no-show uses one", () => {
    expect(afterInterview(base({ stage: "interview" }), "fail")).toEqual({ stage: "interview", credit: null });
    const one = base({ stage: "interview", interviews: [{ result: "absent" }] });
    expect(afterInterview(one, "fail")).toEqual({ stage: "failed", credit: "attempts_used" });
    expect(afterInterview(one, "pass")).toEqual({ stage: "sign", credit: "passed" });
  });
  it("credits a candidate who stops only after reaching the interview", () => {
    expect(reachedInterview(base({ stage: "fix" }))).toBe(false);
    expect(reachedInterview(base({ stage: "interview" }))).toBe(true);
  });
});

describe("checks", () => {
  it("ignores supervisor competency scores stored in the same collection", () => {
    expect(isCandidateAssessment({ traineeId: "t", supervisorId: "s", scores: {}, totalScore: 3 })).toBe(false);
    expect(isCandidateAssessment(base() as unknown as Record<string, unknown>)).toBe(true);
  });
  it("blocks an expired credential", () => {
    expect(credentialValid("2026-10-01", "2026-11-01")).toBe(false);
    expect(credentialValid("2027-03-01", "2026-11-01")).toBe(true);
    expect(credentialValid("", "2026-11-01")).toBe(false);
  });
  it("counts working days Sunday to Thursday", () => {
    // Thu 2026-11-26 → Thu 2026-12-03: Sun, Mon, Tue, Wed, Thu = 5
    expect(workingDaysSince("2026-11-26", "2026-12-03")).toBe(5);
  });
  it("flags late reviews and close deadlines", () => {
    expect(alertsOf(base({ stage: "review", reviewDueFrom: "2026-11-19" }), "2026-12-01")).toContain("late_review");
    expect(alertsOf(base({ stage: "upload" }), "2027-01-20")).toContain("deadline_soon");
    expect(alertsOf(base({ stage: "new", evaluatorId: null }), "2026-11-02")).toContain("link");
  });
});

describe("consent letter templates", () => {
  it("offers a template for every consent letter slot, and the file ships", () => {
    const slots = requiredDocuments({ intake: { employment: "part_time" } }).filter((d) => d.key.startsWith("consent"));
    expect(slots.map((d) => d.key)).toEqual(["consentFamily", "consentCenter"]);
    for (const d of slots) {
      expect(DOCUMENT_TEMPLATES[d.key]?.length).toBeGreaterThan(0);
      for (const t of DOCUMENT_TEMPLATES[d.key]) expect(existsSync(join(process.cwd(), "public", t.file))).toBe(true);
    }
  });
});

describe("the second signature", () => {
  it("is dated the day after the evaluator's signature, by Riyadh's calendar", () => {
    expect(secondSignDay("2026-12-29T09:00:00.000Z")).toBe("2026-12-30");
    expect(secondSignDay("2026-12-31T22:30:00.000Z")).toBe("2027-01-02");
    expect(secondSignDay(undefined)).toBe("");
  });
  it("leaves the case waiting for the admin to send", () => {
    expect(alertsOf(base({ stage: "send" }), "2026-12-31")).toEqual(["ready_to_send"]);
    expect(boardStage(base({ stage: "send" }), "2027-12-31")).toBe("send");
  });
});
