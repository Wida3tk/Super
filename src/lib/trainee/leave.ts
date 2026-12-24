/**
 * A trainee on leave (إجازة): set by the academic advisor from the trainee file.
 * While it runs the trainee cannot add or send hours. It ends on its own on the
 * return date, or earlier when the advisor ends it.
 */
export interface TraineeLeave {
  /** First day of the leave, Riyadh date. */
  from: string;
  /** Return date: the trainee is back and can log hours from this day. */
  until: string;
  reason?: string;
  setAt: string;
  /** Set when the advisor ends the leave before the return date. */
  endedAt?: string;
  /** The trainee's postponement request this leave was approved from. */
  requestId?: string;
  /** The return date the reminder was sent for, so it goes out once. */
  reminderSentFor?: string;
}

export const MAX_LEAVE_DAYS = 365;
const DAY = 86400000;
const isDay = (v: unknown): v is string => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v;
};

/** Today's date in Riyadh, as YYYY-MM-DD. */
export const riyadhToday = (now = new Date()) => new Date(now.getTime() + 3 * 3600e3).toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

export function leaveActive(leave: TraineeLeave | null | undefined, today: string): leave is TraineeLeave {
  return !!leave && !leave.endedAt && isDay(leave.from) && isDay(leave.until) && leave.from <= today && today < leave.until;
}

/** Leave that is set but has not started yet. */
export function leaveUpcoming(leave: TraineeLeave | null | undefined, today: string): leave is TraineeLeave {
  return !!leave && !leave.endedAt && isDay(leave.from) && isDay(leave.until) && today < leave.from;
}

/** The return reminder goes out the day before the return date, once. */
export function returnReminderDue(leave: TraineeLeave | null | undefined, today: string) {
  return leaveActive(leave, today) && addDays(today, 1) === leave.until && leave.reminderSentFor !== leave.until;
}

export type LeaveError = "INVALID_DATES" | "RETURN_BEFORE_START" | "START_IN_PAST" | "TOO_LONG";

/** Checks the dates the advisor entered. An empty start means today. */
export function validateLeave(input: { from?: string; until?: string }, today: string): { from: string; until: string } | { error: LeaveError } {
  const from = input.from || today;
  const until = input.until || "";
  if (!isDay(from) || !isDay(until)) return { error: "INVALID_DATES" };
  if (from < today) return { error: "START_IN_PAST" };
  if (until <= from) return { error: "RETURN_BEFORE_START" };
  if (daysBetween(from, until) > MAX_LEAVE_DAYS) return { error: "TOO_LONG" };
  return { from, until };
}

/** Leave that is running or still to come. */
export const leaveOpen = (leave: TraineeLeave | null | undefined, today: string): leave is TraineeLeave => leaveActive(leave, today) || leaveUpcoming(leave, today);

/**
 * The leave an approved postponement request turns into. Approved after its start, it runs from
 * today. A leave already recorded for the same return date is linked, not announced twice; any
 * other open leave has to be ended first.
 */
export function leaveFromRequest(
  request: { id: string; startDate?: string; returnDate?: string },
  current: TraineeLeave | null | undefined,
  today: string,
  setAt: string,
): { leave: TraineeLeave; announce: boolean } | { error: LeaveError | "LEAVE_EXISTS" } {
  const start = String(request.startDate || "");
  if (!isDay(start)) return { error: "INVALID_DATES" };
  const dates = validateLeave({ from: start < today ? today : start, until: request.returnDate }, today);
  if ("error" in dates) return dates;
  if (leaveOpen(current, today)) {
    const sameStart = current.from === start || (current.from <= today && start <= today);
    if (current.until !== dates.until || !sameStart) return { error: "LEAVE_EXISTS" };
    return { leave: { ...current, requestId: request.id }, announce: false };
  }
  return { leave: { ...dates, setAt, requestId: request.id }, announce: true };
}

const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
/** «الأحد، 3 يناير 2027» */
export function arabicDay(day: string) {
  const d = new Date(`${day}T00:00:00Z`);
  return `${DAYS[d.getUTCDay()]}، ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
