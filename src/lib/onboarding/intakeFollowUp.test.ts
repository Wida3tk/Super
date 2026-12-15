import { describe, expect, it } from "vitest";
import { daysSince, intakeCancellable, intakeFollowUp, traineeReminderDue, workingDaysSince } from "./intake";

// Riyadh is UTC+3. 2026-12-13 is a Sunday.
const at = (s: string) => new Date(s);

describe("intake follow-up", () => {
  it("counts calendar days on the Riyadh calendar", () => {
    expect(daysSince("2026-12-13T20:30:00Z", at("2026-12-14T06:00:00Z"))).toBe(1); // 23:30 on the 13th → the 14th in Riyadh
    expect(daysSince("2026-12-13T21:30:00Z", at("2026-12-14T06:00:00Z"))).toBe(0); // 00:30 on the 14th in Riyadh
    expect(daysSince("2026-12-13T08:00:00Z", at("2026-12-16T08:00:00Z"))).toBe(3);
    expect(daysSince("bad", at("2026-12-16T08:00:00Z"))).toBe(0);
  });
  it("skips Friday and Saturday for working days", () => {
    // Thursday 17th → Sunday 20th: only Sunday counts.
    expect(workingDaysSince("2026-12-17T08:00:00Z", at("2026-12-20T08:00:00Z"))).toBe(1);
    expect(workingDaysSince("2026-12-13T08:00:00Z", at("2026-12-15T08:00:00Z"))).toBe(2);
  });
  it("flags a trainee who has not booked after three days", () => {
    const f = { status: "awaiting_booking" as const, updatedAt: "2026-12-13T08:00:00Z" };
    expect(intakeFollowUp(f, at("2026-12-15T08:00:00Z"))).toMatchObject({ late: false, owner: "trainee", days: 2 });
    expect(intakeFollowUp(f, at("2026-12-16T08:00:00Z"))).toMatchObject({ late: true, owner: "trainee", reason: "لم يحجز المقابلة، فُتح الطلب منذ 3 أيام" });
  });
  it("waits for the interview date before chasing the supervisor", () => {
    const f = { status: "interview_booked" as const, updatedAt: "2026-12-01T08:00:00Z", bookingDate: "2026-12-15" };
    expect(intakeFollowUp(f, at("2026-12-15T15:00:00Z"))).toMatchObject({ late: false, owner: "supervisor" });
    expect(intakeFollowUp(f, at("2026-12-16T08:00:00Z"))).toMatchObject({ late: true, owner: "supervisor", days: 1 });
    expect(intakeFollowUp({ ...f, bookingDate: undefined }, at("2026-12-30T08:00:00Z"))).toMatchObject({ late: false });
  });
  it("counts the decision from the interview", () => {
    const f = { status: "awaiting_decision" as const, updatedAt: "2026-12-01T08:00:00Z", interviewDoneAt: "2026-12-14T08:00:00Z" };
    expect(intakeFollowUp(f, at("2026-12-15T08:00:00Z"))?.late).toBe(false);
    expect(intakeFollowUp(f, at("2026-12-16T08:00:00Z"))?.late).toBe(true);
  });
  it("gives the accountant working days for the quote", () => {
    const f = { status: "awaiting_quote" as const, updatedAt: "2026-12-17T08:00:00Z" }; // Thursday
    expect(intakeFollowUp(f, at("2026-12-20T08:00:00Z"))).toMatchObject({ late: false, owner: "accountant", days: 1 });
    expect(intakeFollowUp(f, at("2026-12-21T08:00:00Z"))).toMatchObject({ late: true, owner: "accountant", days: 2 });
  });
  it("follows the offer once the quote is out", () => {
    const base = { status: "quote_sent" as const, updatedAt: "2026-12-01T08:00:00Z", offerStepAt: "2026-12-13T08:00:00Z" };
    const now = at("2026-12-16T08:00:00Z");
    expect(intakeFollowUp({ ...base, offerStatus: "quote_sent" }, now)).toMatchObject({ late: true, owner: "trainee" });
    expect(intakeFollowUp({ ...base, offerStatus: "trainee_signing", agreementHeld: true }, now)).toMatchObject({ late: true, owner: "accountant" });
    expect(intakeFollowUp({ ...base, offerStatus: "trainee_signing" }, now)).toMatchObject({ late: true, owner: "trainee" });
    expect(intakeFollowUp({ ...base, offerStatus: "supervisor_signing" }, now)).toMatchObject({ late: true, owner: "supervisor" });
    expect(intakeFollowUp({ ...base, offerStatus: "payment_pending" }, now)).toMatchObject({ late: false, owner: "trainee" });
    expect(intakeFollowUp({ ...base, offerStatus: "admin_review" }, now)).toMatchObject({ late: true, owner: "accountant" });
    expect(intakeFollowUp({ ...base, offerStatus: "approved" }, now)).toBeNull();
  });
  it("has nothing to follow on closed requests", () => {
    expect(intakeFollowUp({ status: "activated", updatedAt: "2026-12-01T08:00:00Z" }, at("2026-12-16T08:00:00Z"))).toBeNull();
    expect(intakeFollowUp({ status: "cancelled", updatedAt: "2026-12-01T08:00:00Z" }, at("2026-12-16T08:00:00Z"))).toBeNull();
  });
  it("reminds the trainee twice at most", () => {
    const f = { status: "awaiting_booking" as const, updatedAt: "2026-12-13T08:00:00Z" };
    expect(traineeReminderDue(f, 0, at("2026-12-15T08:00:00Z"))).toBeNull();
    expect(traineeReminderDue(f, 0, at("2026-12-16T08:00:00Z"))).toEqual({ count: 1 });
    expect(traineeReminderDue(f, 1, at("2026-12-18T08:00:00Z"))).toBeNull();
    expect(traineeReminderDue(f, 1, at("2026-12-20T08:00:00Z"))).toEqual({ count: 2 });
    expect(traineeReminderDue(f, 2, at("2026-12-30T08:00:00Z"))).toBeNull();
    expect(traineeReminderDue({ status: "awaiting_quote", updatedAt: "2026-12-01T08:00:00Z" }, 0, at("2026-12-30T08:00:00Z"))).toBeNull();
  });
});

describe("requests that need the assistant", () => {
  const now = new Date("2026-12-16T08:00:00Z");
  it("flags a closed quote request or a cancelled quote", () => {
    expect(intakeFollowUp({ status: "awaiting_quote", updatedAt: "2026-12-16T07:00:00Z", quoteRequestClosed: true }, now)).toMatchObject({ late: true, owner: "assistant" });
    expect(intakeFollowUp({ status: "quote_sent", updatedAt: "2026-12-16T07:00:00Z", offerStatus: "cancelled" }, now)).toMatchObject({ late: true, owner: "assistant" });
  });
  it("lets the assistant cancel only where no quote is in play", () => {
    expect(intakeCancellable({ status: "awaiting_booking" })).toBe(true);
    expect(intakeCancellable({ status: "awaiting_decision" })).toBe(true);
    expect(intakeCancellable({ status: "interview_booked" })).toBe(false);
    expect(intakeCancellable({ status: "awaiting_quote" })).toBe(false);
    expect(intakeCancellable({ status: "awaiting_quote", quoteRequestClosed: true })).toBe(true);
    expect(intakeCancellable({ status: "quote_sent", offerStatus: "payment_pending" })).toBe(false);
    expect(intakeCancellable({ status: "quote_sent", offerStatus: "cancelled" })).toBe(true);
    expect(intakeCancellable({ status: "activated" })).toBe(false);
  });
});
