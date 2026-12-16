import { describe, expect, it } from "vitest";
import { initialIntakeStatus, intakeAllowsBooking, intakeOpen, parseIntakeInput, type Intake } from "./intake";

const base: Intake = {
  paid: true, orderRef: "A-1", supervisorScope: "list", supervisorIds: ["s1"], status: "awaiting_booking",
  createdBy: "a", createdByName: "م", createdAt: "", updatedAt: "",
};
const form = { name: "ريم", email: "Reem@Example.com ", phone: "0500000000", license: "QBA", orderRef: "ع-77", supervisorScope: "list", supervisorIds: ["s1", "s1", "s2"] };

describe("intake", () => {
  it("allows booking only with allowed supervisors while bookable", () => {
    expect(intakeAllowsBooking(base, "s1")).toBe(true);
    expect(intakeAllowsBooking(base, "s2")).toBe(false);
    expect(intakeAllowsBooking({ ...base, supervisorScope: "all", supervisorIds: [] }, "s9")).toBe(true);
    expect(intakeAllowsBooking({ ...base, status: "declined" }, "s1")).toBe(true);
    expect(intakeAllowsBooking({ ...base, status: "interview_booked" }, "s1")).toBe(false);
    expect(intakeAllowsBooking({ ...base, paid: false as never }, "s1")).toBe(false);
    expect(intakeAllowsBooking(undefined, "s1")).toBe(false);
  });
  it("treats activated and cancelled as closed", () => {
    expect(intakeOpen(base)).toBe(true);
    expect(intakeOpen({ ...base, status: "activated" })).toBe(false);
    expect(intakeOpen({ ...base, status: "cancelled" })).toBe(false);
  });
  it("parses and normalises the assistant form", () => {
    const parsed = parseIntakeInput(form);
    expect("value" in parsed && parsed.value).toMatchObject({ email: "reem@example.com", supervisorIds: ["s1", "s2"], interviewDone: false, wantsToContinue: false });
    expect(parseIntakeInput({ ...form, supervisorScope: "all" })).toMatchObject({ value: { supervisorIds: [] } });
  });
  it("rejects incomplete forms", () => {
    expect(parseIntakeInput({ ...form, orderRef: "" })).toEqual({ error: "ORDER_REQUIRED" });
    expect(parseIntakeInput({ ...form, supervisorIds: [] })).toEqual({ error: "SUPERVISORS_REQUIRED" });
    expect(parseIntakeInput({ ...form, license: "ABAT" })).toEqual({ error: "INVALID_DATA" });
    expect(parseIntakeInput({ ...form, license: "ABAT", serviceType: "post_license" })).toMatchObject({ value: { license: "ABAT", serviceType: "post_license" } });
    expect(parseIntakeInput({ ...form, serviceType: "other" })).toMatchObject({ value: { serviceType: "fieldwork" } });
    expect(parseIntakeInput({ ...form, interviewDone: true })).toEqual({ error: "INTERVIEW_SUPERVISOR_REQUIRED" });
    expect(parseIntakeInput({ ...form, supervisorIds: ["a/b"] })).toEqual({ error: "INVALID_DATA" });
  });
  it("starts where the interview stands", () => {
    expect(initialIntakeStatus({ interviewDone: false, wantsToContinue: true })).toBe("awaiting_booking");
    expect(initialIntakeStatus({ interviewDone: true, wantsToContinue: false })).toBe("awaiting_decision");
    expect(initialIntakeStatus({ interviewDone: true, wantsToContinue: true })).toBe("awaiting_quote");
    const parsed = parseIntakeInput({ ...form, wantsToContinue: true });
    expect("value" in parsed && parsed.value.wantsToContinue).toBe(false);
  });
});
