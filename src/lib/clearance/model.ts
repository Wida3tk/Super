// Financial clearance at the end of supervision, the same path as the certificates system:
// finance decides (not required / amount due / no amount or paid) → the trainee reviews, agrees
// and draws a signature → a signed PDF with its signing log goes to the trainee and finance.
// Pure logic only (no I/O) so it is testable.

export const CLEARANCES = "financialClearances";

export type ClearanceStatus =
  | "finance" // waiting for the accountant
  | "due" // an amount is owed: waiting for payment
  | "signing" // issued and sent to the trainee to sign
  | "signed"
  | "not_required";

export const CLEARANCE_STATUS_LABEL: Record<ClearanceStatus, string> = {
  finance: "بانتظار المالية",
  due: "يوجد مبلغ مستحق",
  signing: "بانتظار توقيع المتدرب",
  signed: "موقّعة",
  not_required: "لا تحتاج مخالصة",
};

/** What the accountant records: nodue (no amount), due (amount owed), paid, or none (no clearance needed). */
export type ClearanceOutcome = "nodue" | "due" | "paid" | "none";

export type ClearanceData = {
  program: string;
  hours: string;
  total: string;
  start: string; // yyyy-mm-dd
  clearDate: string; // yyyy-mm-dd
};

export type ClearanceLog = { e: string; at: string; by: string; who: string; ua?: string; ip?: string };

export type Clearance = {
  id: string;
  traineeId: string;
  trainee: { name: string; email: string; phone: string };
  supervisorName: string;
  status: ClearanceStatus;
  data: ClearanceData;
  outcome?: ClearanceOutcome;
  docNo?: string;
  tokenHash?: string;
  signature?: string;
  signedAt?: string;
  pdfPath?: string;
  pdfSha256?: string;
  driveFileId?: string;
  driveError?: string | null;
  log: ClearanceLog[];
  createdAt: string;
  createdBy: string;
  updatedAt: string;
};

/** Wording of the certificates system's clearance (from the SignIt form). */
export const CLEARANCE_TEXT = [
  "أنا الموقع أدناه، أقر وأؤكد بأنني قد قمت بسداد جميع الأقساط المستحقة للخدمة/ المنتج المذكور أعلاه، والتي كانت بذمتي لدى منصة رشد (سلوكيرا).",
  "وبموجب هذا الإقرار، أصرح بأنني قد استلمت جميع المستندات والوثائق المتعلقة بهذه الخدمة/المنتج، وأنني أعفي المنصة من أي التزامات أو مطالبات مستقبلية تتعلق بهذا الأمر.",
  "وعليه، فإنني أقر بإنهاء جميع الالتزامات والمطالبات بيني وبين المنصة فيما يتعلق بهذه الخدمة/المنتج.",
];

export const CLEARANCE_LOG_LABEL: Record<string, string> = {
  created: "إنشاء المستند",
  sent: "إرسال للتوقيع",
  resent: "إعادة إرسال رابط التوقيع",
  viewed: "اطلاع المتدرب",
  signed: "التوقيع",
};

/** Still on the accountant's list. */
export const clearanceOpen = (s: ClearanceStatus) => s === "finance" || s === "due" || s === "signing";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const clean = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** Validates the accountant's decision; returns the merged data or an Arabic error. */
export function applyDecision(current: Pick<Clearance, "status" | "data">, outcome: unknown, input: Partial<ClearanceData>):
  | { ok: true; status: ClearanceStatus; data: ClearanceData; send: boolean }
  | { ok: false; error: string } {
  if (current.status === "signed") return { ok: false, error: "المخالصة موقّعة مسبقًا." };
  if (current.status === "not_required") return { ok: false, error: "سُجّل أن هذا المتدرب لا يحتاج مخالصة." };
  if (current.status === "signing" && outcome !== "none") return { ok: false, error: "المخالصة أُرسلت للتوقيع. استخدم «إعادة إرسال الرابط»." };
  const data: ClearanceData = {
    program: clean(input.program, 160) || current.data.program,
    hours: clean(input.hours, 40),
    total: clean(input.total, 40),
    start: ISO_DAY.test(String(input.start || "")) ? String(input.start) : current.data.start,
    clearDate: ISO_DAY.test(String(input.clearDate || "")) ? String(input.clearDate) : current.data.clearDate,
  };
  if (outcome === "none") return { ok: true, status: "not_required", data: current.data, send: false };
  if (outcome === "due") return { ok: true, status: "due", data, send: false };
  if (outcome !== "nodue" && outcome !== "paid") return { ok: false, error: "اختر نتيجة المخالصة." };
  if (!data.program || !data.hours || !data.total || !data.start || !data.clearDate)
    return { ok: false, error: "أكمل بيانات المخالصة: البرنامج، عدد الساعات، الإجمالي، تاريخ البدء، تاريخ الإخلاء." };
  if (data.clearDate < data.start) return { ok: false, error: "تاريخ الإخلاء قبل تاريخ البدء." };
  return { ok: true, status: "signing", data, send: true };
}

/** CLR-2026-1A2B3C4D */
export const clearanceNumber = (year: number, random: string) => `CLR-${year}-${random.replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase()}`;
