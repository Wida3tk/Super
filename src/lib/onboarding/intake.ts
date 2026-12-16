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
  name: string; email: string; phone: string; license: "QASP-S" | "QBA" | "ABAT"; orderRef: string;
  /** Fieldwork toward the licence, or supervision after it (ABAT is post-licence only). */
  serviceType: "fieldwork" | "post_license";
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
  const serviceType = body.serviceType === "post_license" ? "post_license" : "fieldwork";
  const license = body.license;
  if (license !== "QASP-S" && license !== "QBA" && !(license === "ABAT" && serviceType === "post_license")) return { error: "INVALID_DATA" };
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
  return { value: { name, email, phone, license, serviceType, orderRef, supervisorScope, supervisorIds, interviewDone, interviewSupervisorId, wantsToContinue: interviewDone && body.wantsToContinue === true } };
}

/** Where a new request starts: booking, the trainee's decision, or straight to the accountant. */
export function initialIntakeStatus(input: Pick<IntakeInput, "interviewDone" | "wantsToContinue">): IntakeStatus {
  if (!input.interviewDone) return "awaiting_booking";
  return input.wantsToContinue ? "awaiting_quote" : "awaiting_decision";
}

export type QuoteRequestStatus = "pending" | "quoted" | "cancelled";
export const QUOTE_REQUESTS = "quoteRequests";

/** Who has to move for a request to go forward. */
export type FollowUpOwner = "trainee" | "supervisor" | "accountant" | "assistant";
export type IntakeFollowUp = { late: boolean; owner: FollowUpOwner; reason: string; since: string; days: number; limit: number };

export const OWNER_LABEL: Record<FollowUpOwner, string> = { trainee: "المتدرب", supervisor: "المشرف", accountant: "المحاسب", assistant: "المساعد" };

/** Facts the follow-up needs about a request, gathered by the server from the trainee, its booking and its offer. */
export type FollowUpFacts = {
  status: IntakeStatus;
  updatedAt: string;
  interviewDoneAt?: string;
  bookingDate?: string; // YYYY-MM-DD of the booked interview
  offerStatus?: string;
  offerStepAt?: string; // when the offer entered its current step
  agreementHeld?: boolean;
  quoteRequestClosed?: boolean; // the accountant closed the quote request without a quote
};

const DAY = 86_400_000;
const riyadhDate = (at: Date) => new Date(at.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);

/** Whole days since `since`, counted on the Riyadh calendar. */
export function daysSince(since: string, now: Date) {
  const start = Date.parse(since);
  if (!Number.isFinite(start)) return 0;
  return Math.max(0, Math.round((Date.parse(riyadhDate(now)) - Date.parse(riyadhDate(new Date(start)))) / DAY));
}

/** Working days since `since` (Sunday to Thursday; Friday and Saturday are the weekend). */
export function workingDaysSince(since: string, now: Date) {
  const start = Date.parse(since);
  if (!Number.isFinite(start)) return 0;
  const end = Date.parse(riyadhDate(now));
  let day = Date.parse(riyadhDate(new Date(start))), count = 0;
  while (day < end) {
    day += DAY;
    const weekday = new Date(day).getUTCDay();
    if (weekday !== 5 && weekday !== 6) count += 1;
  }
  return count;
}

/** How long each step may wait before the assistant sees it as late. Accountant steps count working days. */
export const FOLLOW_UP_LIMITS = { booking: 3, decision: 2, quote: 2, acceptQuote: 3, sendAgreement: 2, traineeSign: 3, supervisorSign: 3, payment: 5, confirmPayment: 2, interviewRecord: 1 } as const;

/**
 * Where an open request is waiting, on whom, and whether it is late. Activated and cancelled
 * requests have nothing to follow up. Pure, so the board, the alerts and the tests agree.
 */
export function intakeFollowUp(f: FollowUpFacts, now: Date): IntakeFollowUp | null {
  const L = FOLLOW_UP_LIMITS;
  const calendar = (owner: FollowUpOwner, since: string, limit: number, reason: (d: number) => string) => {
    const days = daysSince(since, now);
    return { late: days >= limit, owner, reason: reason(days), since, days, limit };
  };
  const working = (since: string, limit: number, reason: (d: number) => string) => {
    const days = workingDaysSince(since, now);
    return { late: days >= limit, owner: "accountant" as const, reason: reason(days), since, days, limit };
  };
  const ago = (d: number) => (d === 0 ? "اليوم" : d === 1 ? "منذ يوم" : d === 2 ? "منذ يومين" : d <= 10 ? `منذ ${d} أيام` : `منذ ${d} يومًا`);
  const workAgo = (d: number) => (d === 0 ? "اليوم" : d === 1 ? "منذ يوم عمل" : d === 2 ? "منذ يومي عمل" : d <= 10 ? `منذ ${d} أيام عمل` : `منذ ${d} يوم عمل`);
  switch (f.status) {
    case "awaiting_booking": return calendar("trainee", f.updatedAt, L.booking, (d) => `لم يحجز المقابلة، فُتح الطلب ${ago(d)}`);
    case "declined": return calendar("trainee", f.updatedAt, L.booking, (d) => `لم يحجز مع مشرف آخر بعد اعتذاره ${ago(d)}`);
    case "interview_booked": {
      if (!f.bookingDate) return { late: false, owner: "supervisor", reason: "بانتظار موعد المقابلة", since: f.updatedAt, days: 0, limit: L.interviewRecord };
      const after = daysSince(`${f.bookingDate}T12:00:00+03:00`, now);
      if (riyadhDate(now) <= f.bookingDate) return { late: false, owner: "supervisor", reason: `المقابلة في ${f.bookingDate}`, since: f.updatedAt, days: 0, limit: L.interviewRecord };
      return { late: after >= L.interviewRecord, owner: "supervisor", reason: `مرّ موعد المقابلة ${ago(after)} ولم يسجّل المشرف اكتمالها`, since: f.bookingDate, days: after, limit: L.interviewRecord };
    }
    case "awaiting_decision": return calendar("trainee", f.interviewDoneAt || f.updatedAt, L.decision, (d) => `لم يسجّل قراره، انتهت المقابلة ${ago(d)}`);
    case "awaiting_quote":
      if (f.quoteRequestClosed) return { late: true, owner: "assistant", reason: "أغلق المحاسب طلب عرض السعر دون إرسال عرض", since: f.updatedAt, days: daysSince(f.updatedAt, now), limit: 0 };
      return working(f.updatedAt, L.quote, (d) => `لم يُرسل عرض السعر، طُلب ${workAgo(d)}`);
    case "quote_sent": {
      const since = f.offerStepAt || f.updatedAt;
      switch (f.offerStatus) {
        case "trainee_signing":
          return f.agreementHeld
            ? working(since, L.sendAgreement, (d) => `لم تُرسل الاتفاقية للمتدرب، قبل العرض ${workAgo(d)}`)
            : calendar("trainee", since, L.traineeSign, (d) => `لم يوقّع الاتفاقية، أُرسلت ${ago(d)}`);
        case "supervisor_signing": return calendar("supervisor", since, L.supervisorSign, (d) => `لم يوقّع المشرف الاتفاقية، وقّع المتدرب ${ago(d)}`);
        case "payment_pending": return calendar("trainee", since, L.payment, (d) => `لم يسدد، اكتمل التوقيع ${ago(d)}`);
        case "admin_review": return working(since, L.confirmPayment, (d) => `لم يُؤكَّد السداد، رُفع الإيصال ${workAgo(d)}`);
        case "approved": return null;
        case "cancelled": return { late: true, owner: "assistant", reason: "أُلغي عرض السعر، يحتاج الطلب قرارًا", since, days: daysSince(since, now), limit: 0 };
        default: return calendar("trainee", since, L.acceptQuote, (d) => `لم يقبل عرض السعر، أُرسل ${ago(d)}`);
      }
    }
    default: return null;
  }
}

/** Automatic reminders to the trainee: after these many days without booking or a decision, at most twice. */
export const TRAINEE_REMINDER_DAYS: Partial<Record<IntakeStatus, number[]>> = { awaiting_booking: [3, 7], declined: [3, 7], awaiting_decision: [2, 5] };

/** The automatic reminder due today for a request, or null. `sent` counts reminders already sent for this step. */
export function traineeReminderDue(f: Pick<FollowUpFacts, "status" | "updatedAt" | "interviewDoneAt">, sent: number, now: Date) {
  const days = TRAINEE_REMINDER_DAYS[f.status];
  if (!days || sent >= days.length) return null;
  const since = f.status === "awaiting_decision" ? f.interviewDoneAt || f.updatedAt : f.updatedAt;
  return daysSince(since, now) >= days[sent] ? { count: sent + 1 } : null;
}

/**
 * The assistant may cancel a request before the accountant has anything to do with it,
 * or once the accountant closed it without a quote or the quote was cancelled.
 */
export const intakeCancellable = (f: Pick<FollowUpFacts, "status" | "quoteRequestClosed" | "offerStatus">) =>
  ["awaiting_booking", "declined", "awaiting_decision"].includes(f.status) ||
  (f.status === "awaiting_quote" && !!f.quoteRequestClosed) || (f.status === "quote_sent" && f.offerStatus === "cancelled");
/** The assistant may record an interview held outside the system's booking, or one the supervisor forgot to mark. */
export const INTAKE_RECORDABLE: IntakeStatus[] = ["awaiting_booking", "declined", "interview_booked"];
/** Statuses where the assistant may resend the trainee's booking or decision email. */
export const INTAKE_REMINDABLE: IntakeStatus[] = ["awaiting_booking", "declined", "awaiting_decision"];
