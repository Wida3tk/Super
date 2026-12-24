import { addDays, arabicDay, daysBetween, leaveActive, validateLeave, type LeaveError, type TraineeLeave } from "@/lib/trainee/leave";

/**
 * Supervisor leave. The supervisor asks from their portal and the admin decides. The approved
 * dates are kept on the supervisor (`leave`), and nobody can book them on those days.
 * Policy: ask a week ahead, and arrange cover when it is longer than two weeks.
 */
export const NOTICE_DAYS = 7;
export const COVER_AFTER_DAYS = 14;

/** What the supervisor record keeps: dates only. The reason stays on the request. */
export type SupervisorLeave = TraineeLeave;

export type LeaveRequestStatus = "pending" | "approved" | "rejected" | "cancelled";
export interface SupervisorLeaveRequest {
  id: string;
  supervisorId: string;
  supervisorName: string;
  from: string;
  /** Return date: back at work from this day. */
  until: string;
  reason: string;
  coverage: string;
  /** Asked with less than a week's notice. */
  shortNotice: boolean;
  status: LeaveRequestStatus;
  adminNote: string;
  /** What the trainees were told about cover, written by the admin. */
  traineeNote?: string;
  createdAt: string;
  decidedAt?: string;
  endedAt?: string;
}

export const REQUEST_STATUS: Record<LeaveRequestStatus, string> = {
  pending: "بانتظار القرار", approved: "معتمدة", rejected: "مرفوضة", cancelled: "ملغاة",
};

export type RequestError = LeaveError | "REASON_REQUIRED" | "COVERAGE_REQUIRED";

export function validateRequest(input: { from?: string; until?: string; reason?: string; coverage?: string }, today: string):
  { from: string; until: string; reason: string; coverage: string; shortNotice: boolean } | { error: RequestError } {
  if (!input.from) return { error: "INVALID_DATES" };
  const dates = validateLeave(input, today);
  if ("error" in dates) return dates;
  const reason = String(input.reason || "").trim().slice(0, 500);
  const coverage = String(input.coverage || "").trim().slice(0, 500);
  if (reason.length < 3) return { error: "REASON_REQUIRED" };
  if (needsCover(dates.from, dates.until) && coverage.length < 3) return { error: "COVERAGE_REQUIRED" };
  return { ...dates, reason, coverage, shortNotice: daysBetween(today, dates.from) < NOTICE_DAYS };
}

export const needsCover = (from: string, until: string) => daysBetween(from, until) > COVER_AFTER_DAYS;

/** True when the supervisor is away on this day, so it cannot be booked. */
export const awayOn = (leave: SupervisorLeave | null | undefined, day: string) => leaveActive(leave, day);

export const leavePeriod = (from: string, until: string) =>
  `من ${arabicDay(from)} حتى ${arabicDay(addDays(until, -1))}`;

const counted = (n: number, one: string, two: string, few: string) => (n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${one}`);
/** «جلسة إشراف و3 مقابلات», or empty when nothing is booked. */
export const bookedText = (b: { sessions: number; interviews: number }) => [
  b.sessions ? counted(b.sessions, "جلسة إشراف", "جلستا إشراف", "جلسات إشراف") : "",
  b.interviews ? counted(b.interviews, "مقابلة", "مقابلتان", "مقابلات") : "",
].filter(Boolean).join(" و");

export const LEAVE_ERRORS: Record<string, string> = {
  INVALID_DATES: "أكمل تاريخ البداية وتاريخ العودة.",
  START_IN_PAST: "تاريخ البداية فات.",
  RETURN_BEFORE_START: "تاريخ العودة لازم يكون بعد البداية.",
  TOO_LONG: "المدة أطول من سنة. راجع التواريخ.",
  REASON_REQUIRED: "اكتب سبب الإجازة.",
  COVERAGE_REQUIRED: "الإجازة أطول من أسبوعين. اكتب ترتيب التغطية لمتدربيك.",
  PENDING_EXISTS: "عندك طلب بانتظار القرار.",
  LEAVE_EXISTS: "فيه إجازة معتمدة قائمة أو قادمة. لازم تنتهي أو تُنهى أولًا.",
  NOT_PENDING: "اتُّخذ قرار في هذا الطلب. حدّث الصفحة.",
  NO_ACTIVE_LEAVE: "لا توجد إجازة قائمة من هذا الطلب.",
  DATES_PASSED: "موعد العودة المطلوب انتهى. ارفض الطلب.",
};
export const leaveError = (code?: string) => LEAVE_ERRORS[code || ""] || "تعذّر تنفيذ الطلب. حاول مرة ثانية.";
