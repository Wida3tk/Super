/**
 * The monthly satisfaction survey: the trainee rates their supervisor, the supervisor rates
 * their own experience. It opens near the end of the month and can be put off until the month
 * ends; from the first day of the next month the portal asks for it before anything else.
 */
export type SurveyRole = "trainee" | "supervisor";
export interface Question { key: string; text: string }
export interface DueSurvey { month: string; required: boolean }
export interface SurveyAnswer {
  role: SurveyRole;
  personId: string;
  personName: string;
  /** The supervisor being rated; only on trainee answers. */
  supervisorId: string | null;
  month: string;
  scores: Record<string, number>;
  comment: string;
  createdAt: string;
}

/** First month asked about; earlier months are never requested. */
export const FIRST_MONTH = "2026-12";
export const OPENS_ON_DAY = 25;
export const COMMENT_MAX = 1000;
/** Average or overall score at or below this is marked for follow-up. */
export const LOW_SCORE = 2.5;
export const SCALE = ["غير راضٍ إطلاقًا", "غير راضٍ", "محايد", "راضٍ", "راضٍ جدًا"];

export const QUESTIONS: Record<SurveyRole, Question[]> = {
  trainee: [
    { key: "clarity", text: "وضوح الشرح والتوجيه في جلسات الإشراف" },
    { key: "commitment", text: "التزام المشرف بالمواعيد وتنظيم الجلسات" },
    { key: "responsiveness", text: "سرعة الرد على استفساراتك" },
    { key: "feedback", text: "فائدة ملاحظات المشرف في تطوير أدائك" },
    { key: "respect", text: "التعامل باحترام ومهنية" },
    { key: "overall", text: "رضاك العام عن الإشراف هذا الشهر" },
  ],
  supervisor: [
    { key: "trainees", text: "التزام المتدربين بالحضور والمهام" },
    { key: "platform", text: "سهولة استخدام المنصة" },
    { key: "support", text: "دعم الإدارة وسرعة استجابتها" },
    { key: "procedures", text: "وضوح الإجراءات والمطلوب منك" },
    { key: "workload", text: "مناسبة عدد المتدربين والمواعيد لوقتك" },
    { key: "overall", text: "رضاك العام عن تجربتك هذا الشهر" },
  ],
};

const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
export const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
export const previousMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
};
export const answerId = (role: SurveyRole, personId: string, month: string) => `${role}_${personId}_${month}`;

/** Someone who started on or after the opening day has no month to rate yet. */
export const startedInTime = (since: unknown, month: string) => {
  const day = typeof since === "string" ? since.slice(0, 10) : "";
  return !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < `${month}-${OPENS_ON_DAY}`;
};

/** Months that may be asked for today, the overdue one first. */
export function openSurveys(today: string): DueSurvey[] {
  const month = today.slice(0, 7);
  return [
    { month: previousMonth(month), required: true },
    ...(Number(today.slice(8, 10)) >= OPENS_ON_DAY ? [{ month, required: false }] : []),
  ].filter((s) => s.month >= FIRST_MONTH);
}

/** The supervisor to rate for a month: the earlier one when the present one took over after it ended. */
export function supervisorForMonth(current: string, assignments: { supervisorId?: string; startDate?: string }[], month: string) {
  const started = assignments
    .filter((a) => a.supervisorId && /^\d{4}-\d{2}/.test(String(a.startDate || "")))
    .sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)));
  const byMonthEnd = started.filter((a) => String(a.startDate).slice(0, 7) <= month);
  const currentRows = started.filter((a) => a.supervisorId === current);
  if (!currentRows.length || currentRows.some((a) => byMonthEnd.includes(a))) return current;
  return byMonthEnd[0]?.supervisorId || current;
}

export function validateAnswer(role: SurveyRole, body: { scores?: unknown; comment?: unknown }) {
  const given = (body.scores && typeof body.scores === "object" ? body.scores : {}) as Record<string, unknown>;
  const scores: Record<string, number> = {};
  for (const { key } of QUESTIONS[role]) {
    const score = given[key];
    if (typeof score !== "number" || !Number.isInteger(score) || score < 1 || score > 5) return null;
    scores[key] = score;
  }
  return { scores, comment: String(body.comment ?? "").trim().slice(0, COMMENT_MAX) };
}

/** Average per question and over all of them, or null with no answers. */
export function averages(role: SurveyRole, answers: Pick<SurveyAnswer, "scores">[]) {
  if (!answers.length) return null;
  const by = Object.fromEntries(QUESTIONS[role].map(({ key }) =>
    [key, answers.reduce((n, a) => n + (a.scores[key] || 0), 0) / answers.length]));
  return { by, all: Object.values(by).reduce((n, v) => n + v, 0) / QUESTIONS[role].length };
}

export const needsFollowUp = (a: Pick<SurveyAnswer, "scores">) => a.scores.overall <= LOW_SCORE;

/** Share of answers giving 4 or 5 to a question, or null with no answers. */
export function satisfiedShare(answers: Pick<SurveyAnswer, "scores">[], key: string) {
  return answers.length ? Math.round((answers.filter((a) => a.scores[key] >= 4).length / answers.length) * 100) : null;
}
/** The months ending with this one, oldest first. */
export function monthsUpTo(month: string, count: number, first = "") {
  const out = [month];
  while (out.length < count && previousMonth(out[0]) >= first) out.unshift(previousMonth(out[0]));
  return out;
}
