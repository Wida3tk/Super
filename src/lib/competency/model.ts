/**
 * ABAT competency assessment (تقييم الكفاءة): an independent programme,
 * separate from QASP-S/QBA supervision. Rules confirmed by the program owner
 * (2026-11-30):
 * - The service is open for 3 months from the payment date; after that, or
 *   after 2 interviews without a pass, the candidate renews (2 attempts per
 *   fee, program owner 2026-11-30; it was 3 in the old form).
 * - Only supervisors the admin marks as evaluators can be linked; the admin
 *   links each candidate by hand.
 * - The candidate uploads 12 skills (videos, some with data sheets); the
 *   evaluator accepts each or returns it with a note. Only returned skills are
 *   uploaded again.
 * - Interview: 25 items in 7 domains, score 1 is the highest. Pass, fail or
 *   no-show; each uses one of the 2 attempts.
 * - After a pass the evaluator signs the QABA 15-hour verification form. The
 *   clinical supervisor's signature is added by the platform, dated the next day
 *   (program owner 2026-12-29). The admin then checks the case and sends the
 *   form with its attachments; until then the candidate does not see it.
 * - The evaluator is credited with one assessment when the candidate passes,
 *   or when the candidate stops (attempts used up, deadline passed, withdrawn)
 *   after reaching the interview.
 */

export type Track = "new" | "renewal";
export type Stage = "new" | "upload" | "review" | "fix" | "interview" | "sign" | "clinical" | "send" | "done" | "failed" | "withdrawn";
export type SkillStatus = "missing" | "uploaded" | "submitted" | "ok" | "fix";
export type Employment = "full_time" | "part_time" | "seeking";

export const SERVICE_MONTHS = 3;
/** ABAT competency candidates. Kept apart from competencyAssessments, which holds the supervisor workspace's competency scores. */
export const COMPETENCY_COLLECTION = "competencyCandidates";
export const MAX_INTERVIEWS = 2;
/**
 * The collection is shared with the supervisor workspace's competency scores
 * (traineeId, scores, totalScore…). Only a document with a candidate email and
 * a track is an ABAT competency assessment.
 */
export const isCandidateAssessment = (d: Record<string, unknown>) =>
  typeof d.email === "string" && !!d.email && (d.track === "new" || d.track === "renewal") && typeof d.stage === "string";

/** Arabic count of attempts: محاولة واحدة، محاولتان، 3 محاولات. */
export const attemptsLabel = (n: number) => (n <= 0 ? "لا محاولات" : n === 1 ? "محاولة واحدة" : n === 2 ? "محاولتان" : n <= 10 ? `${n} محاولات` : `${n} محاولة`);
export const REVIEW_WORKING_DAYS = 5;
export const VIDEO_RETENTION_DAYS = 90;
export const MAX_VIDEO_MB = 300;
/** A booked interview can be moved up to this many hours before it. */
export const RESCHEDULE_HOURS = 24;

/** Interview times are Riyadh time (UTC+3 all year), as "YYYY-MM-DDTHH:mm". */
export const riyadhNow = (now = Date.now()) => new Date(now + 3 * 3600e3).toISOString().slice(0, 16);
export const hoursUntil = (at: string, now = Date.now()) => (Date.parse(`${at}:00+03:00`) - now) / 3600e3;

/** The calendar day of a signature in Riyadh (a stored day stays as it is). */
export const signatureDay = (signedAt?: string) =>
  !signedAt ? "" : signedAt.length === 10 ? signedAt : riyadhNow(Date.parse(signedAt)).slice(0, 10);
/** The second signature is dated the day after the evaluator's. */
export const secondSignDay = (evaluatorSignedAt?: string) => {
  const day = signatureDay(evaluatorSignedAt);
  return day ? new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10) : "";
};

export interface SlotDef { key: string; title: string; kind: "video" | "sheet" | "document"; hint?: string }
export interface SkillDef { n: number; key: string; title: string; sheet?: string }

/** Blank Sulukera data-sheet templates the candidate downloads, fills and uploads (public/competency-sheets). */
export const SHEET_TEMPLATES: Record<string, { label: string; file: string }[]> = {
  abc: [{ label: "استمارة ملاحظة السلوك ABC", file: "/competency-sheets/abc.pdf" }],
  measurement: [
    { label: "استمارة الفواصل الزمنية الكاملة", file: "/competency-sheets/whole-interval.pdf" },
    { label: "استمارة الفواصل الزمنية الجزئية", file: "/competency-sheets/partial-interval.pdf" },
  ],
  preference: [
    { label: "تقييم المفضّلات الفردي", file: "/competency-sheets/preference-single.pdf" },
    { label: "تقييم المفضّلات الزوجي", file: "/competency-sheets/preference-paired.pdf" },
    { label: "التقييم المتعدد مع الاستبدال", file: "/competency-sheets/preference-msw.pdf" },
    { label: "التقييم المتعدد دون الاستبدال", file: "/competency-sheets/preference-mswo.pdf" },
  ],
  dtt: [{ label: "بيانات المحاولات المنفصلة", file: "/competency-sheets/dtt.pdf" }, { label: "بيانات تحليل المهمة", file: "/competency-sheets/task-analysis.pdf" }],
  prompting: [{ label: "بيانات تحليل المهمة TA", file: "/competency-sheets/task-analysis.pdf" }],
};

/** Consent letter templates the candidate downloads, signs and uploads in the matching document slot. */
export const DOCUMENT_TEMPLATES: Record<string, { label: string; file: string }[]> = {
  consentFamily: [{ label: "خطاب موافقة الأسرة (عربي وإنجليزي)", file: "/competency-sheets/consent-family.pdf" }],
  consentCenter: [{ label: "خطاب موافقة المركز", file: "/competency-sheets/consent-center.pdf" }],
};

/** The evaluator's task list (قائمة مهام تقييم الكفاءة): confirmed before the interview, and after it. */
export const INTERVIEW_CHECKS = {
  before: [
    "إقرار المرشح بأنه قرأ وفهم ميثاق الأخلاقيات الخاص بـ QABA وسياسات وإجراءات QABA",
    "التأكد من أن الفيديوهات تثبت أن المرشح يُظهر الكفاءة بشكل كامل في كل مجال، مع الإشارة إلى طريقة التسليم التي لوحظت بها",
  ],
  after: [
    "قدّمت للمرشح ملاحظات إشرافية أثناء التقييم وبعده، وأي مهارة تحتاج إجراءً تصحيحيًا يُعاد تقييمها في جلسات إضافية",
  ],
} as const;

/** Skills from the Google Form, per track (ABAT licence / RBT-ABAT renewal). */
export const SKILLS: Record<Track, SkillDef[]> = {
  new: [
    { n: 1, key: "abc", title: "ملاحظة السلوك A-B-C", sheet: "ورقة بيانات ABC" },
    { n: 2, key: "measurement", title: "أسلوب من أساليب القياس", sheet: "ورقة بيانات القياس المستخدم" },
    { n: 3, key: "mo", title: "المحفز التشغيلي MO" },
    { n: 4, key: "preference", title: "تقييم المفضّلات", sheet: "ورقة تقييم المفضّلات المستخدمة" },
    { n: 5, key: "schedule", title: "جدول التعزيز المستخدم مع الحالة" },
    { n: 6, key: "verbal", title: "السلوك اللفظي (التسمية أو الطلب)" },
    { n: 7, key: "antecedent", title: "التدخلات القبلية قبل السلوك" },
    { n: 8, key: "pairing", title: "الاقتران" },
    { n: 9, key: "dtt", title: "التدريب بالمحاولات المنفصلة DTT", sheet: "ورقة بيانات المحاولات المنفصلة" },
    { n: 10, key: "net", title: "التدريب في البيئة الطبيعية NET" },
    { n: 11, key: "prompting", title: "التلقين وتلاشي التلقين", sheet: "ورقة بيانات تحليل المهمة/التلقين" },
    { n: 12, key: "differential", title: "التعزيز التفاضلي" },
  ],
  renewal: [
    { n: 1, key: "preference", title: "تقييم المفضّلات Preference Assessments", sheet: "ورقة تقييم المفضّلات المستخدمة" },
    { n: 2, key: "abc", title: "ملاحظة السلوك A-B-C", sheet: "ورقة بيانات ABC" },
    { n: 3, key: "dtt", title: "التدريب بالمحاولات المنفصلة DTT", sheet: "ورقة بيانات تحليل المهمة" },
    { n: 4, key: "chaining", title: "التسلسل Chaining" },
    { n: 5, key: "shaping", title: "التشكيل Shaping" },
    { n: 6, key: "token", title: "نظام الرموز Token Systems" },
    { n: 7, key: "net", title: "التدريب في البيئة الطبيعية NET" },
    { n: 8, key: "discrimination", title: "تدريب التمييز Discrimination Training" },
    { n: 9, key: "transfer", title: "نقل التحفيز Stimulus Transfer" },
    { n: 10, key: "prompting", title: "التلقين Prompting", sheet: "ورقة بيانات تحليل المهمة/التلقين" },
    { n: 11, key: "crisis", title: "الأزمة والطوارئ Crisis/Emergency" },
    { n: 12, key: "dro", title: "التعزيز التفاضلي DRO" },
  ],
};

export const TRACK_LABEL: Record<Track, string> = { new: "رخصة ABAT جديدة", renewal: "تجديد RBT/ABAT" };
export const EMPLOYMENT_LABEL: Record<Employment, string> = { full_time: "موظف/ة بدوام كامل", part_time: "موظف/ة بدوام جزئي", seeking: "باحث/ة عن عمل" };

export const STAGES: { key: Stage; label: string; who: string; tint: string }[] = [
  { key: "new", label: "جديد", who: "الإدارة: ربط بمقيّم", tint: "#f1f5f9" },
  { key: "upload", label: "رفع المتطلبات", who: "المتدرب: الإقرار والبيانات و12 مهارة", tint: "#eef3ff" },
  { key: "review", label: "مراجعة المقيّم", who: "المقيّم: خلال 5 أيام عمل", tint: "#f3f0ff" },
  { key: "fix", label: "تعديلات", who: "المتدرب: يعيد رفع المرفوض فقط", tint: "#fff4e0" },
  { key: "interview", label: "المقابلة", who: "30 دقيقة، محاولتان", tint: "#e0f2fe" },
  { key: "sign", label: "توقيع المقيّم", who: "نموذج الـ 15 ساعة", tint: "#fce7f3" },
  { key: "clinical", label: "جاري التوقيع من المشرف", who: "يُضاف تلقائيًا في اليوم التالي", tint: "#fae8ff" },
  { key: "send", label: "مراجعة وإرسال", who: "الإدارة: تحقق ثم إرسال", tint: "#fef3c7" },
  { key: "done", label: "مكتمل", who: "وصل النموذج للمتدرب", tint: "#e7f7ef" },
];

/** Interview form (نموذج تقييم الكفاءة PDF): 25 items, 7 domains. */
export const INTERVIEW_DOMAINS: { title: string; items: string[] }[] = [
  { title: "المبادئ الأساسية لـ ABA", items: ["تحديد السوابق، السلوك، العواقب لسلوك معيّن", "وصف السلوك بطريقة موضوعية قابلة للقياس", "تحديد المحفز التشغيلي في مثال أو موقف", "تحديد المعززات الأولية و/أو الثانوية في مثال أو موقف", "تحديد الجداول الزمنية للتعزيز", "وصف مكونات السلوك اللفظي (الطلب، التسمية، الترديد الصوتي، الرد المبني على السياق) في مثال محدد"] },
  { title: "التدخلات السابقة", items: ["تحديد مكونات خطة دعم السلوك الإيجابي الحالية، مثل الدعم البصري والتدريب على التواصل الوظيفي"] },
  { title: "اكتساب المهارات", items: ["تنفيذ المهارات اللازمة لبدء الاقتران مع عميل معيّن", "استخدام المحاولات المنفصلة في البيئة المفتعلة وفي البيئة الطبيعية", "تنفيذ إجراءات التلقين وتلاشي التلقين السريعة والمناسبة"] },
  { title: "تدخلات الحد من السلوك", items: ["تحديد مكونات خطة التدخل السلوكي الحالية استناداً إلى وظيفة السلوك", "تنفيذ مكونات خطة التدخل السلوكي الحالية (تقديم التعزيز في الوقت المناسب وبطريقة مجدولة، وتجاهل السلوكيات غير المرغوبة)", "تسجيل البيانات بدقة لاكتساب المهارات والتدخلات السلوكية (المدة والتكرار وغيرها)"] },
  { title: "احترافية", items: ["إظهار التواصل المهني والمهارات اللازمة للعمل ضمن فريق متعدد التخصصات", "إظهار استعداد للتعلم والاستفادة من التعليقات"] },
  { title: "المعرفة الأساسية للتوحد", items: ["تعريف التوحد حسب الدليل التشخيصي، النسخة الأحدث", "تاريخ التوحد", "مقارنة التوحد في الدليل التشخيصي (تصنيف، معايير، محكات، مستويات الخطورة)", "معدل الانتشار", "الأسباب وراء زيادة الانتشار", "الاضطرابات المصاحبة لاضطراب طيف التوحد", "أسباب اضطراب طيف التوحد", "عوامل الخطر"] },
  { title: "الاعتبارات القانونية والأخلاقية", items: ["تحديد المخاطر التي تهدد السرية والخصوصية في التدخل وحفظ السجلات والإشراف وتقديم الخدمة عن بعد ووسائل التواصل", "تحديد المواقف التي قد تتعرض فيها استمرارية الخدمة للخطر وتلزم التشاور مع المشرف (العلاقة المزدوجة، السلوكيات الجديدة)"] },
];
export const INTERVIEW_ITEM_COUNT = INTERVIEW_DOMAINS.reduce((n, d) => n + d.items.length, 0);
export const SCORES = [1, 2, 3] as const;

/** The QABA 15-hour verification form attestations. */
export const ATTESTATIONS = [
  "I attest the above information is factual and true to the best of my knowledge.",
  "I attest the hours and dates of this document meet the QABA standards.",
  "I attest all activities and observations conducted during this supervision align with the QABA fieldwork standards and were behavior analytic in nature.",
  "I attest the learner data was kept confidential during the duration of the fieldwork.",
  "I attest that during the time of supervision I maintained an active certification and/or license from an accredited certifying entity.",
  "I attest the supervisee successfully completed the ABAT Fieldwork Assessment.",
];
export const FIELDWORK_HOURS = { direct: 13.5, supervised: 1.5, total: 15 };

export interface SkillState { status: SkillStatus; fileId?: string; fileName?: string; sheetId?: string; sheetName?: string; note?: string; uploadedAt?: string; reviewedAt?: string }
export interface Interview { at?: string; link?: string; result?: "pass" | "fail" | "absent"; scores?: number[]; comments?: string; areas?: string[]; checks?: { before: boolean[]; after: boolean[] }; recordedAt?: string; by?: string }
export interface Signature { name: string; credential: string; board: string; number: string; expiresAt: string; email: string; phone?: string; signedAt: string; by: string }

export interface Assessment {
  id: string;
  name: string;
  email: string;
  phone?: string;
  track: Track;
  stage: Stage;
  paidAt: string;
  evaluatorId?: string | null;
  intake?: { agreed?: boolean; nameAr?: string; nameEn?: string; phone?: string; employment?: Employment; submittedAt?: string };
  documents?: Record<string, { fileId: string; fileName: string; uploadedAt: string }>;
  skills?: Record<string, SkillState>;
  round?: number;
  submittedAt?: string | null;
  reviewDueFrom?: string | null;
  interviews?: Interview[];
  nextInterview?: { at: string; link?: string | null; slotId?: string | null; calendarEventId?: string | null } | null;
  verification?: { periodStart?: string; periodEnd?: string; evaluator?: Signature; clinical?: Signature };
  credited?: { evaluatorId: string; month: string; reason: string } | null;
  completedAt?: string | null;
  readyAt?: string;
  secondSignBlockedAt?: string | null;
  returnNote?: string | null;
  createdAt?: string;
}

const DAY = 86400000;
const dayOf = (iso?: string | null) => String(iso || "").slice(0, 10);

export function addMonths(date: string, months: number) {
  const [y, m, d] = date.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

/** Last day the service is open: 3 months from the payment date. */
export function deadlineOf(a: Pick<Assessment, "paidAt">) {
  return addMonths(dayOf(a.paidAt), SERVICE_MONTHS);
}

export function daysLeft(a: Pick<Assessment, "paidAt">, today: string) {
  return Math.round((Date.parse(`${deadlineOf(a)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY);
}

const OPEN: Stage[] = ["new", "upload", "review", "fix", "interview"];
/** Deadline passed while the candidate still had work to do. Signing after a pass is never blocked. */
export function isExpired(a: Pick<Assessment, "paidAt" | "stage">, today: string) {
  return OPEN.includes(a.stage) && daysLeft(a, today) < 0;
}

export function interviewsUsed(a: Pick<Assessment, "interviews">) {
  return (a.interviews || []).filter((i) => i.result).length;
}

export function skillList(a: Pick<Assessment, "track">) {
  return SKILLS[a.track] || SKILLS.new;
}

export function needsCenterLetter(a: Pick<Assessment, "intake">) {
  return a.intake?.employment !== "seeking";
}

/** Documents the candidate uploads before the skills. */
export function requiredDocuments(a: Pick<Assessment, "intake">): SlotDef[] {
  const docs: SlotDef[] = [
    { key: "cert40", title: "شهادة الـ 40 ساعة", kind: "document" },
    { key: "consentFamily", title: "خطاب موافقة الأسرة", kind: "document", hint: "مطلوب لجميع المتدربين" },
  ];
  if (needsCenterLetter(a)) docs.push({ key: "consentCenter", title: "خطاب موافقة المركز", kind: "document", hint: "للموظفين" });
  return docs;
}

export function skillReady(def: SkillDef, s?: SkillState) {
  return !!s?.fileId && (!def.sheet || !!s.sheetId);
}

/** What the candidate still has to do before they can send for review. */
export function readiness(a: Assessment) {
  const intakeDone = !!(a.intake?.agreed && a.intake.nameAr && a.intake.nameEn && a.intake.phone && a.intake.employment);
  const docs = requiredDocuments(a);
  const docsMissing = docs.filter((d) => !a.documents?.[d.key]?.fileId).map((d) => d.title);
  const skills = skillList(a);
  // In a fix round only the returned skills need a new upload.
  const pending = skills.filter((d) => {
    const s = a.skills?.[d.key];
    if (a.stage === "fix") return s?.status === "fix";
    return !skillReady(d, s);
  });
  const accepted = skills.filter((d) => a.skills?.[d.key]?.status === "ok").length;
  return { intakeDone, docsMissing, pending: pending.map((d) => d.key), accepted, total: skills.length, canSubmit: intakeDone && !docsMissing.length && !pending.length };
}

/** Review decisions apply only to skills that were submitted in this round. */
export function applyReview(a: Assessment, decisions: Record<string, { ok: boolean; note?: string }>, at: string) {
  const skills = { ...(a.skills || {}) };
  const waiting = skillList(a).filter((d) => skills[d.key]?.status === "submitted");
  const missing = waiting.filter((d) => !decisions[d.key]);
  if (missing.length) return { error: "REVIEW_INCOMPLETE" as const, missing: missing.map((d) => d.key) };
  for (const d of waiting) {
    const dec = decisions[d.key];
    if (!dec.ok && !String(dec.note || "").trim()) return { error: "NOTE_REQUIRED" as const, missing: [d.key] };
    skills[d.key] = { ...skills[d.key], status: dec.ok ? "ok" : "fix", note: dec.ok ? "" : String(dec.note).trim().slice(0, 1000), reviewedAt: at };
  }
  const anyFix = skillList(a).some((d) => skills[d.key]?.status === "fix");
  return { skills, stage: (anyFix ? "fix" : "interview") as Stage };
}

/** Result of an interview: which stage follows, and whether the evaluator is credited. */
export function afterInterview(a: Assessment, result: "pass" | "fail" | "absent") {
  const used = interviewsUsed(a) + 1;
  if (result === "pass") return { stage: "sign" as Stage, credit: "passed" };
  if (used >= MAX_INTERVIEWS) return { stage: "failed" as Stage, credit: "attempts_used" };
  return { stage: "interview" as Stage, credit: null };
}

/** Whether a candidate who stops now still counts for the evaluator. */
export function reachedInterview(a: Pick<Assessment, "stage" | "interviews">) {
  return ["interview", "sign", "clinical", "send", "done", "failed"].includes(a.stage) || interviewsUsed(a as Assessment) > 0;
}

export function credentialValid(expiresAt: string | undefined, today: string) {
  const d = dayOf(expiresAt);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= today;
}

/** Working days (Sunday–Thursday) between two dates, the start excluded. */
export function workingDaysSince(from: string, today: string) {
  let n = 0;
  const end = Date.parse(`${today}T00:00:00Z`);
  for (let t = Date.parse(`${dayOf(from)}T00:00:00Z`) + DAY; t <= end; t += DAY) {
    const wd = new Date(t).getUTCDay();
    if (wd !== 5 && wd !== 6) n += 1;
  }
  return n;
}

export type Alert = "link" | "late_review" | "deadline_soon" | "expired" | "awaiting_clinical" | "awaiting_evaluator_sign" | "ready_to_send";
export function alertsOf(a: Assessment, today: string): Alert[] {
  const out: Alert[] = [];
  if (a.stage === "new" || !a.evaluatorId) out.push("link");
  if (a.stage === "review" && a.reviewDueFrom && workingDaysSince(a.reviewDueFrom, today) > REVIEW_WORKING_DAYS) out.push("late_review");
  if (isExpired(a, today)) out.push("expired");
  else if (OPEN.includes(a.stage) && daysLeft(a, today) <= 21) out.push("deadline_soon");
  if (a.stage === "sign") out.push("awaiting_evaluator_sign");
  if (a.stage === "clinical") out.push("awaiting_clinical");
  if (a.stage === "send") out.push("ready_to_send");
  return out;
}

/** The board column a candidate shows in. */
export function boardStage(a: Assessment, today: string): Stage | "closed" {
  if (a.stage === "failed" || a.stage === "withdrawn" || isExpired(a, today)) return "closed";
  return a.stage;
}

export function safeFolderName(name: string, id: string) {
  return `${(name || "متدرب").replace(/[\\/:*?"<>|]/g, "-").trim().slice(0, 80)} — ${id.slice(0, 6)}`;
}
