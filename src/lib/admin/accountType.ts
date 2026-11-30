/**
 * Kinds of provider accounts (the supervisors collection):
 * - "supervisor" (or none): initial interviews and supervision, public profile;
 * - "consultant": consultations, public profile, no trainees;
 * - "evaluator": competency assessment only (تقييم الكفاءة): no public page,
 *   no bookings, no supervision trainees or seats.
 */
export type AccountType = "supervisor" | "consultant" | "evaluator";

export const accountTypeOf = (s?: { accountType?: unknown } | null): AccountType =>
  s?.accountType === "consultant" ? "consultant" : s?.accountType === "evaluator" ? "evaluator" : "supervisor";

/** Can take supervision trainees, seats and initial interviews. */
export const offersSupervision = (s?: { accountType?: unknown } | null) => accountTypeOf(s) === "supervisor";

/** Shown on the public site (supervisors and consultants, never evaluator-only accounts). */
export const isPublicProvider = (s?: { accountType?: unknown } | null) => accountTypeOf(s) !== "evaluator";

export const isEvaluatorOnly = (s?: { accountType?: unknown } | null) => accountTypeOf(s) === "evaluator";
