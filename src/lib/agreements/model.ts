// Supervision quotes and agreements for NEW trainees: the quote, then the agreement signed by the
// trainee, then the supervisor, then the first payment; confirming it stamps the agreement and
// opens the trainee's account. Pure logic only (no I/O) so it is testable.

export type TraineeLicense = "QBA" | "QASP-S" | "ABAT";
/** Fieldwork toward a licence, or supervision after it: 5% of each month's work hours, sold as a monthly package. */
import type { ServiceType } from "@/lib/postLicense";
export type { ServiceType };
export const SERVICE_LABEL: Record<ServiceType, string> = { fieldwork: "إشراف الخبرة الميدانية", post_license: "إشراف بعد الرخصة 5%" };
/** Monthly packages for post-licence supervision (sheet «نموذج الإشراف بعد الرخصة 2025»). */
export const POST_LICENSE_PACKAGES = [1, 4, 7];
export const POST_LICENSE_MONTHS = 12;
export type SupervisorTier = "beginner" | "expert";
export type OfferStatus =
  | "quote_sent" // waiting for the trainee to accept the quote
  | "trainee_signing" // quote accepted, agreement waiting for the trainee
  | "supervisor_signing" // trainee signed, waiting for the supervisor
  | "payment_pending" // both signed, waiting for the payment link and its confirmation
  | "admin_review" // both signed, waiting for the admin stamp (offers signed before payments existed)
  | "approved" // paid and stamped, PDF saved to Drive and emailed, trainee account opened
  | "cancelled";

export const STATUS_LABEL: Record<OfferStatus, string> = {
  quote_sent: "بانتظار موافقة المتدرب على العرض",
  trainee_signing: "بانتظار توقيع المتدرب",
  supervisor_signing: "بانتظار توقيع المشرف",
  payment_pending: "بانتظار السداد",
  admin_review: "بانتظار اعتماد الإدارة",
  approved: "معتمدة",
  cancelled: "ملغاة",
};

export const ADMIN_EMAIL = "info@sulukera.com";
export const VAT_RATE = 0.15;
/** Platform commission on the supervisor's hourly rate (sheet «النموذج», May 2025). */
export const DEFAULT_COMMISSION = 0.2;
/** ABAT is a flat client price per hour before VAT (sheet: supervisor 77 + platform 23). */
export const ABAT_CLIENT_RATE = 100;
export const QUOTE_VALID_DAYS = 14;

export const LICENSES: Record<TraineeLicense, { label: string; fieldHours: number; supervisionHours: number; months: number; perMonth?: boolean }> = {
  QBA: { label: "محلل السلوك المؤهل QBA", fieldHours: 2000, supervisionHours: 100, months: 18 },
  "QASP-S": { label: "مساعد محلل السلوك QASP-S", fieldHours: 1000, supervisionHours: 50, months: 12 },
  // ABAT packages are hours per month (1, 4 or 7).
  ABAT: { label: "فني تحليل السلوك ABAT", fieldHours: 0, supervisionHours: 1, months: 12, perMonth: true },
};

export const TIER_LABEL: Record<SupervisorTier, string> = { beginner: "1 – 5 سنوات", expert: "6 سنوات فأكثر" };

/** Supervisor hourly rate by supervisor credential family and experience (sheet «النموذج»). */
export function supervisorHourlyRate(credential: string, tier: SupervisorTier): number | null {
  const c = credential.toUpperCase();
  if (c.startsWith("BCBA")) return tier === "expert" ? 110 : 90;
  if (c === "QBA") return tier === "expert" ? 97 : 77;
  return null; // e.g. QASP-S supervisors: the accountant types the rate
}

/** Supervisor details from the price sheet «خبرات المشرفين», keyed by lower-case email. Numbers the sheet
 *  stored as dates, or repeated for two people, are left blank for the accountant to fill in. */
export const SUPERVISOR_CATALOG: Record<string, { credential: string; licenseNo: string; tier: SupervisorTier }> = {
  "nalzrayer@sulukera.com": { credential: "BCBA-D", licenseNo: "", tier: "expert" },
  "nalzrayer@behavtech.sa": { credential: "BCBA-D", licenseNo: "", tier: "expert" },
  "nahla.habib@yahoo.com": { credential: "QBA", licenseNo: "13316", tier: "expert" },
  "nahla.habib77@gmail.com": { credential: "QBA", licenseNo: "13316", tier: "expert" },
  "monabazaid@gmail.com": { credential: "BCBA", licenseNo: "", tier: "expert" },
  "mouaffaq2024@gmail.com": { credential: "QBA", licenseNo: "14456", tier: "expert" },
  "lama.zarah@yahoo.com": { credential: "BCBA", licenseNo: "62384-22-1", tier: "expert" },
  "master.bcba@gmail.com": { credential: "BCBA", licenseNo: "", tier: "beginner" },
  "marwahelmy292@gmail.com": { credential: "QBA", licenseNo: "13902", tier: "beginner" },
  "sabhaayoub1@gmail.com": { credential: "QBA", licenseNo: "14192", tier: "beginner" },
  "noor.alfuoad@gmail.com": { credential: "QBA", licenseNo: "14265", tier: "beginner" },
  "m7mdmagdi@gmail.com": { credential: "QBA", licenseNo: "16171", tier: "beginner" },
  "d_sh557@hotmail.com": { credential: "QBA", licenseNo: "15644", tier: "beginner" },
  "yasmeenalsuqair@gmail.com": { credential: "QBA", licenseNo: "", tier: "beginner" },
  "jehadalhashem134@gmail.com": { credential: "QBA", licenseNo: "19105", tier: "beginner" },
  "jomana.ashoor@gmail.com": { credential: "QBA", licenseNo: "17733", tier: "beginner" },
  "maria.adel.gh@gmail.com": { credential: "QASP-S", licenseNo: "16075", tier: "beginner" },
  "nojoud1995.sa@gmail.com": { credential: "QASP-S", licenseNo: "19282", tier: "beginner" },
};

export type Pricing = {
  license: TraineeLicense;
  /** Missing on offers made before post-licence supervision existed: fieldwork (ABAT was always monthly). */
  service?: ServiceType;
  /** Total supervision hours (for a monthly service: hours per month). */
  hours: number;
  months: number;
  /** Price per hour to the trainee before VAT. */
  clientRate: number;
  /** Manual discount in SAR before VAT (usually 0). */
  discount: number;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** ABAT is only offered after the licence. */
export const serviceOf = (p: Pick<Pricing, "license" | "service">): ServiceType => (p.license === "ABAT" || p.service === "post_license" ? "post_license" : "fieldwork");
/** Hours are per month: post-licence supervision, ABAT included. */
export const isMonthly = (p: Pick<Pricing, "license" | "service">) => serviceOf(p) === "post_license" || !!LICENSES[p.license]?.perMonth;
/** Defaults for a new quote: the licence's fieldwork package, or one hour a month for 12 months after the licence. */
export function defaultPackage(license: TraineeLicense, service: ServiceType) {
  if (license === "ABAT" || service === "post_license") return { hours: POST_LICENSE_PACKAGES[0], months: POST_LICENSE_MONTHS };
  return { hours: LICENSES[license].supervisionHours, months: LICENSES[license].months };
}
/** «إشراف بعد الرخصة 5% · فني تحليل السلوك ABAT» */
export const serviceTitle = (p: Pick<Pricing, "license" | "service">) =>
  serviceOf(p) === "post_license" ? `${SERVICE_LABEL.post_license} · ${LICENSES[p.license]?.label || p.license}` : LICENSES[p.license]?.label || p.license;

/** The suggested client rate: supervisor rate plus the platform commission, or the ABAT flat rate. */
export function suggestedClientRate(license: TraineeLicense, supervisorRate: number | null, commission = DEFAULT_COMMISSION) {
  if (license === "ABAT") return ABAT_CLIENT_RATE;
  return supervisorRate == null ? null : r2(supervisorRate * (1 + commission));
}

export function totals(p: Pricing) {
  const totalHours = isMonthly(p) ? p.hours * p.months : p.hours;
  const gross = r2(totalHours * p.clientRate);
  const subtotal = r2(Math.max(0, gross - (p.discount || 0)));
  const vat = r2(subtotal * VAT_RATE);
  const total = r2(subtotal + vat);
  // Equal instalments rounded down to the halala; the last one settles the remainder.
  const monthly = Math.floor((total / p.months) * 100) / 100;
  const lastMonthly = r2(total - monthly * (p.months - 1));
  return { totalHours, gross, subtotal, vat, total, monthly, lastMonthly };
}

export function pricingErrors(p: Pricing): string[] {
  const errors: string[] = [];
  if (!LICENSES[p.license]) errors.push("الرخصة غير معروفة");
  if (p.service && p.service !== "fieldwork" && p.service !== "post_license") errors.push("نوع الخدمة غير معروف");
  if (p.license === "ABAT" && p.service === "fieldwork") errors.push("رخصة ABAT متاحة للإشراف بعد الرخصة فقط");
  if (isMonthly(p) && p.hours > 31) errors.push("ساعات الإشراف الشهرية غير صحيحة");
  if (!(p.hours > 0) || p.hours > 2000) errors.push("عدد الساعات غير صحيح");
  if (!Number.isInteger(p.months) || p.months < 1 || p.months > 36) errors.push("المدة غير صحيحة");
  if (!(p.clientRate > 0) || p.clientRate > 1000) errors.push("سعر الساعة غير صحيح");
  if (!(p.discount >= 0)) errors.push("الخصم غير صحيح");
  else if (p.license && LICENSES[p.license] && p.discount >= r2((isMonthly(p) ? p.hours * p.months : p.hours) * p.clientRate))
    errors.push("الخصم أكبر من المبلغ");
  return errors;
}

/** SLK-Q-2026-0001 / SLK-A-2026-0001 */
export const documentNumber = (kind: "Q" | "A", year: number, seq: number) => `SLK-${kind}-${year}-${String(seq).padStart(4, "0")}`;

/** Who may act on an offer in its current status. */
export function nextActor(status: OfferStatus): "trainee" | "supervisor" | "admin" | null {
  if (status === "quote_sent" || status === "trainee_signing") return "trainee";
  if (status === "supervisor_signing") return "supervisor";
  if (status === "admin_review") return "admin";
  return null;
}

/**
 * While true, the agreement is not sent automatically after the quote is accepted: finance either
 * uploads the trainee's agreement file or chooses to send the built-in template, case by case.
 * An offer that already has an uploaded file is released as soon as the quote is accepted.
 */
export const AGREEMENT_ON_HOLD = true;
/** The trainee is at the agreement step, waiting for finance to release it. */
export const agreementHeld = (o: Pick<Offer, "status" | "agreementSentAt">) => AGREEMENT_ON_HOLD && o.status === "trainee_signing" && !o.agreementSentAt;
/** Finance may still upload, replace or remove the agreement file: nobody has signed it yet. */
export const agreementEditable = (o: Pick<Offer, "status">) => o.status === "quote_sent" || o.status === "trainee_signing";

export const NEXT_STATUS: Partial<Record<OfferStatus, OfferStatus>> = {
  quote_sent: "trainee_signing",
  trainee_signing: "supervisor_signing",
  supervisor_signing: "payment_pending",
  payment_pending: "approved",
  admin_review: "approved",
};

/** A drawn signature: a PNG data URL of a sensible size. */
export function validSignature(value: unknown): value is string {
  const m = String(value || "").match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return false;
  const bytes = Math.floor((m[1].length * 3) / 4);
  return bytes >= 800 && bytes <= 300_000;
}

export const validNationalId = (value: string) => /^[12]\d{9}$/.test(value);
export const validEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

export type LogEntry = { e: string; at: string; by: string; who: string; ua?: string; ip?: string };

export type Offer = {
  id: string;
  status: OfferStatus;
  quoteNo: string;
  agreementNo: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  validUntil: string; // YYYY-MM-DD
  trainee: { name: string; email: string; phone: string; nationalId: string };
  supervisor: { id: string; name: string; email: string; credential: string; licenseNo: string; tier: SupervisorTier };
  pricing: Pricing;
  traineeTokenHash: string;
  supervisorTokenHash: string;
  quoteAcceptedAt?: string;
  quoteSignature?: string;
  traineeSignedAt?: string;
  traineeSignature?: string;
  supervisorSignedAt?: string;
  supervisorSignature?: string;
  approvedAt?: string;
  approvedBy?: string;
  fingerprint?: string;
  /** A per-trainee agreement file uploaded by finance, signed instead of the built-in template. */
  agreementFile?: AgreementFile;
  /** When the agreement was released to the trainee while the template is on hold. */
  agreementSentAt?: string;
  driveQuoteFileId?: string;
  driveAgreementFileId?: string;
  driveError?: string;
  cancelledAt?: string;
  cancelReason?: string;
  /** Payment link the accountant sends after both signatures. */
  paymentLink?: string;
  paymentLinkSentAt?: string;
  /** Set when the accountant confirms the first payment. */
  paidAt?: string;
  paidInstallments?: number;
  paymentReference?: string;
  /** The trainee account opened on confirmation, or why it was not. */
  traineeId?: string;
  planId?: string;
  provisionNote?: string;
  /** Earlier terms, kept each time finance edits the quote before the trainee signs. */
  revisions?: OfferRevision[];
  log: LogEntry[];
};

export type OfferRevision = { at: string; by: string; status: OfferStatus; pricing: Pricing; supervisor: Offer["supervisor"]; trainee: Offer["trainee"]; quoteAcceptedAt: string | null };

export type AgreementFile = { path: string; name: string; size: number; sha256: string; uploadedAt: string; uploadedBy: string };
/** Largest agreement file finance may upload. */
export const AGREEMENT_FILE_MAX = 4 * 1024 * 1024; // under the hosting request limit (4.5MB)

export type InstallmentStatus = "due" | "paid" | "cancelled";
export type Installment = { id: string; title: string; amount: number; dueDate: string; status: InstallmentStatus; paidAt?: string; paymentLink?: string; paymentLinkSentAt?: string; reference?: string };

/** Adds whole months to a YYYY-MM-DD date, clamping to the month's last day. */
export function addMonths(day: string, months: number) {
  const [y, m, d] = day.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

/**
 * The monthly schedule of an agreement: one instalment a month from the first payment, the last one
 * settling the remainder. The first `paidCount` are marked paid on `startDay`.
 */
export function installmentSchedule(p: Pricing, startDay: string, paidCount = 1, reference = ""): Installment[] {
  const t = totals(p);
  const count = Math.max(0, Math.min(p.months, Math.floor(paidCount)));
  return Array.from({ length: p.months }, (_, i) => {
    const paid = i < count;
    return {
      id: `i${i + 1}`,
      title: `القسط ${i + 1}`,
      amount: i === p.months - 1 ? t.lastMonthly : t.monthly,
      dueDate: addMonths(startDay, i),
      status: paid ? "paid" : "due",
      ...(paid ? { paidAt: startDay, ...(reference ? { reference } : {}) } : {}),
    };
  });
}

export const paidTotal = (items: Installment[]) => r2(items.filter((x) => x.status === "paid").reduce((sum, x) => sum + x.amount, 0));
/** Unpaid and past its due date (dates as YYYY-MM-DD in Riyadh). */
export const isOverdue = (x: Pick<Installment, "status" | "dueDate">, today: string) => x.status === "due" && x.dueDate < today;
/** A payment link the trainee can open: https only. */
export function validPaymentLink(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 1000) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/** Signing-log events shown in the PDF the parties receive; everything else stays internal. */
export const PUBLIC_LOG_EVENTS = ["created", "quote_accepted", "trainee_signed", "supervisor_signed", "approved"];

export const LOG_LABEL: Record<string, string> = {
  created: "أصدر عرض السعر",
  quote_viewed: "فتح عرض السعر",
  quote_accepted: "وافق على عرض السعر ووقّعه",
  agreement_viewed: "فتح الاتفاقية",
  trainee_signed: "وقّع المتدرب الاتفاقية",
  supervisor_viewed: "فتح المشرف الاتفاقية",
  supervisor_signed: "وقّع المشرف الاتفاقية",
  approved: "اعتمدت منصة سلوكيرا الاتفاقية وختمتها",
  payment_link_sent: "أرسل رابط السداد",
  payment_confirmed: "أكّد السداد",
  resent: "أعاد إرسال الرابط",
  auto_reminder: "أُرسل تذكير تلقائي",
  cancelled: "ألغى العرض",
  edited: "عدّل عرض السعر وأرسله من جديد",
  agreement_uploaded: "رفع ملف الاتفاقية",
  agreement_file_removed: "حذف ملف الاتفاقية المرفوع",
  agreement_sent: "أرسل الاتفاقية للمتدرب",
};

/** Automatic reminders: the first after this many days of waiting, then at this interval. */
export const REMINDER_EVERY_DAYS = 2;
export const REMINDER_MAX = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Who should get an automatic reminder now, if anyone. The wait starts when the step began or when
 * the link was last sent (by hand or by an earlier reminder); reminders stop after REMINDER_MAX per
 * step, and an expired quote is left to the admin.
 */
export function reminderDue(o: Pick<Offer, "status" | "createdAt" | "quoteAcceptedAt" | "traineeSignedAt" | "validUntil" | "log">, now: Date) {
  const who = o.status === "quote_sent" || o.status === "trainee_signing" ? "trainee" : o.status === "supervisor_signing" ? "supervisor" : null;
  if (!who) return null;
  const stepStart = o.status === "quote_sent" ? o.createdAt : o.status === "trainee_signing" ? o.quoteAcceptedAt : o.traineeSignedAt;
  if (!stepStart) return null;
  if (o.status === "quote_sent" && o.validUntil < new Date(now.getTime() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10)) return null;
  const sends = (o.log || []).filter((x) => (x.e === "auto_reminder" || x.e === "resent") && x.at > stepStart);
  const sent = sends.filter((x) => x.e === "auto_reminder").length;
  if (sent >= REMINDER_MAX) return null;
  const last = [stepStart, ...sends.map((x) => x.at)].sort().pop()!;
  // The job runs once a day, so allow half a day of slack: the reminder goes out on the second morning.
  if (now.getTime() - new Date(last).getTime() < (REMINDER_EVERY_DAYS - 0.5) * DAY_MS) return null;
  return { who, count: sent + 1, last: sent + 1 === REMINDER_MAX } as const;
}
