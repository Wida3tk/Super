/**
 * Paid initial-interview requests opened by an administrative assistant (orders paid through عصارة).
 * The record lives on the onboarding trainee as `intake` and follows the trainee from booking
 * the interview to the accountant's quote and the activated service.
 */
export type IntakeStatus =
  | "awaiting_booking" // the trainee has to book an interview with one of the allowed supervisors
  | "interview_booked"
  | "awaiting_decision" // interview done, waiting for «هل ترغب في الاستمرار؟»
  | "declined" // the trainee declined; may book another allowed supervisor
  | "awaiting_quote" // continue: the accountant has a quote request
  | "quote_sent"
  | "activated"
  | "cancelled";

export type Intake = {
  paid: true;
  orderRef: string;
  supervisorScope: "all" | "list";
  supervisorIds: string[];
  status: IntakeStatus;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  interviewSupervisorId?: string;
  interviewDoneAt?: string;
  bookingId?: string;
  quoteRequestId?: string;
  offerId?: string;
};

export const INTAKE_LABEL: Record<IntakeStatus, string> = {
  awaiting_booking: "بانتظار حجز المقابلة",
  interview_booked: "المقابلة محجوزة",
  awaiting_decision: "بانتظار قرار المتدرب",
  declined: "لم يرغب بالاستمرار، يمكنه حجز مشرف آخر",
  awaiting_quote: "بانتظار عرض السعر من المحاسب",
  quote_sent: "أُرسل عرض السعر",
  activated: "فُعّلت الخدمة",
  cancelled: "ملغى",
};

const BOOKABLE: IntakeStatus[] = ["awaiting_booking", "declined"];

export function intakeOpen(intake: Partial<Intake> | null | undefined): intake is Intake {
  return !!intake && intake.paid === true && !!intake.status && !["activated", "cancelled"].includes(intake.status);
}

/** The interview pause is lifted only for a paid, open request and only for the supervisors it allows. */
export function intakeAllowsBooking(intake: Partial<Intake> | null | undefined, supervisorId: string) {
  if (!intakeOpen(intake) || !BOOKABLE.includes(intake.status)) return false;
  return intake.supervisorScope === "all" || (Array.isArray(intake.supervisorIds) && intake.supervisorIds.includes(supervisorId));
}

export type IntakeInput = {
  name: string; email: string; phone: string; license: "QASP-S" | "QBA"; orderRef: string;
  supervisorScope: "all" | "list"; supervisorIds: string[];
  interviewDone: boolean; interviewSupervisorId: string; wantsToContinue: boolean;
};

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const docId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 200 && !value.includes("/") && value !== "." && value !== "..";

/** Validates the assistant's form. The caller still checks scope, duplicates and the supervisors themselves. */
export function parseIntakeInput(body: Record<string, unknown>): { value: IntakeInput } | { error: string } {
  const name = text(body.name, 200), email = text(body.email, 200).toLowerCase(), phone = text(body.phone, 30);
  const orderRef = text(body.orderRef, 80);
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !phone) return { error: "INVALID_DATA" };
  if (body.license !== "QASP-S" && body.license !== "QBA") return { error: "INVALID_DATA" };
  if (!orderRef) return { error: "ORDER_REQUIRED" };
  const supervisorScope = body.supervisorScope === "all" ? "all" : body.supervisorScope === "list" ? "list" : null;
  if (!supervisorScope) return { error: "INVALID_DATA" };
  const ids = Array.isArray(body.supervisorIds) ? body.supervisorIds : [];
  if (!ids.every(docId)) return { error: "INVALID_DATA" };
  const supervisorIds = supervisorScope === "all" ? [] : [...new Set(ids as string[])];
  if (supervisorScope === "list" && (supervisorIds.length === 0 || supervisorIds.length > 30)) return { error: "SUPERVISORS_REQUIRED" };
  const interviewDone = body.interviewDone === true;
  const interviewSupervisorId = interviewDone ? text(body.interviewSupervisorId, 200) : "";
  if (interviewDone && !docId(interviewSupervisorId)) return { error: "INTERVIEW_SUPERVISOR_REQUIRED" };
  return { value: { name, email, phone, license: body.license, orderRef, supervisorScope, supervisorIds, interviewDone, interviewSupervisorId, wantsToContinue: interviewDone && body.wantsToContinue === true } };
}

/** Where a new request starts: booking, the trainee's decision, or straight to the accountant. */
export function initialIntakeStatus(input: Pick<IntakeInput, "interviewDone" | "wantsToContinue">): IntakeStatus {
  if (!input.interviewDone) return "awaiting_booking";
  return input.wantsToContinue ? "awaiting_quote" : "awaiting_decision";
}

export type QuoteRequestStatus = "pending" | "quoted" | "cancelled";
export const QUOTE_REQUESTS = "quoteRequests";
