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

/** Marked by the admin as a competency evaluator (any account type). */
export const isCompetencyEvaluator = (s?: { competencyEvaluator?: unknown } | null) => s?.competencyEvaluator === true;

/** Can be in an administrative assistant's scope: takes supervision trainees, or evaluates competency candidates. */
export const assistantScopeProvider = (s?: { accountType?: unknown; competencyEvaluator?: unknown; isActive?: unknown } | null) =>
  !!s && s.isActive !== false && (offersSupervision(s) || isCompetencyEvaluator(s));

/**
 * Has a real public bio. Dots, symbols and the placeholder the importer wrote do not count.
 * The home page lists only providers with one (program owner, 2026-12-31).
 */
export const hasPublicBio = (bio: unknown) => {
  const text = String(bio || "").trim();
  return !text.startsWith("مشرف إشراف ميداني في سلوكيرا") && (text.match(/\p{L}/gu) || []).length >= 15;
};
