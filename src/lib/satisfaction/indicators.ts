/**
 * Observed supervision indicators for the satisfaction page: numbers the platform records by
 * itself, by month, next to what trainees and supervisors say in the survey.
 */
export interface ActivityRow {
  traineeId: string; supervisorId: string; month: string; type: string; hours: number; status: string;
  createdAt: string; reviewedAt: string;
  /** Written with its approval by an import or a supervisor's session: nobody had to review it. */
  imported: boolean;
}
export interface MessageRow { conversation: string; supervisorId: string; at: string; fromTrainee: boolean }
export interface ApprovalRow { traineeId: string; month: string }
export interface SessionRow { supervisorId: string; month: string; absence: boolean }
export interface IndicatorData { activities: ActivityRow[]; messages: MessageRow[]; approvals: ApprovalRow[]; sessions: SessionRow[] }

export type IndicatorKey = "hours" | "coverage" | "review" | "reply" | "approval" | "absence";
export interface Point { month: string; value: number | null; text: string; note: string }
export interface Indicator { key: IndicatorKey; title: string; about: string; axis: string; percent: boolean; points: Point[] }
/** What the administration aims for; the satisfaction target is out of 5. Unset ones draw no line. */
export type TargetKey = "satisfaction" | IndicatorKey;
export type Targets = Partial<Record<TargetKey, number>>;

export const TARGETS: { key: TargetKey; label: string; max: number }[] = [
  { key: "satisfaction", label: "رضا المتدربين من 5", max: 5 },
  { key: "hours", label: "ساعات الإشراف لكل متدرب", max: 50 },
  { key: "coverage", label: "نسبة من أخذوا جلسة %", max: 100 },
  { key: "review", label: "زمن مراجعة الساعات بالأيام", max: 60 },
  { key: "reply", label: "زمن الرد على الرسائل بالساعات", max: 500 },
  { key: "approval", label: "نسبة اعتماد الشهر %", max: 100 },
  { key: "absence", label: "نسبة غياب المتدربين %", max: 100 },
];

/** Empty clears a target; null means something in the form is not a valid number. */
export function parseTargets(body: unknown): Targets | null {
  if (!body || typeof body !== "object") return null;
  const out: Targets = {};
  for (const { key, max } of TARGETS) {
    const raw = (body as Record<string, unknown>)[key];
    if (raw === undefined || raw === null || raw === "") continue;
    const value = Number(raw);
    if (typeof raw === "object" || typeof raw === "boolean" || !Number.isFinite(value) || value <= 0 || value > max) return null;
    out[key] = value;
  }
  return out;
}

/** Imported rows count only by their hours, so alike ones are added up to keep the cached data small. */
export function compact(rows: ActivityRow[]) {
  const merged = new Map<string, ActivityRow>();
  const out: ActivityRow[] = [];
  for (const row of rows) {
    if (!row.imported) { out.push(row); continue; }
    const key = [row.traineeId, row.supervisorId, row.month, row.type, row.status].join("|"), seen = merged.get(key);
    if (seen) seen.hours += row.hours;
    else merged.set(key, { ...row, createdAt: "", reviewedAt: "" });
  }
  return [...out, ...merged.values()];
}

const HOUR = 3600000;
export const riyadhMonth = (iso: string) => {
  const time = Date.parse(iso);
  return Number.isFinite(time) ? new Date(time + 3 * HOUR).toISOString().slice(0, 7) : "";
};
const isSupervision = (type: string) => type.startsWith("supervision_");
const short = (n: number) => String(Math.round(n * 10) / 10);
const percent = (part: number, whole: number) => Math.round((part / whole) * 100);

export function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b), mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export const hoursText = (n: number) => {
  if (n < 1) return "أقل من ساعة";
  const whole = Math.round(n);
  return whole === 1 ? "ساعة" : whole === 2 ? "ساعتان" : whole <= 10 ? `${whole} ساعات` : `${whole} ساعة`;
};
export const daysText = (n: number) => {
  if (n < 1) return hoursText(n * 24);
  const value = Math.round(n * 10) / 10;
  return value === 1 ? "يوم" : value === 2 ? "يومان" : value >= 3 && value <= 10 && Number.isInteger(value) ? `${value} أيام` : `${value} يوم`;
};

/** Each wait starts at the trainee's first message since the supervisor last wrote. */
export function replyWaits(messages: MessageRow[]) {
  const threads = new Map<string, MessageRow[]>();
  for (const m of messages) threads.set(m.conversation, [...(threads.get(m.conversation) || []), m]);
  const waits: { supervisorId: string; month: string; hours: number | null }[] = [];
  for (const thread of threads.values()) {
    let open: MessageRow | null = null;
    for (const m of thread.sort((a, b) => a.at.localeCompare(b.at))) {
      if (m.fromTrainee) open ||= m;
      else if (open) {
        waits.push({ supervisorId: open.supervisorId, month: riyadhMonth(open.at), hours: (Date.parse(m.at) - Date.parse(open.at)) / HOUR });
        open = null;
      }
    }
    if (open) waits.push({ supervisorId: open.supervisorId, month: riyadhMonth(open.at), hours: null });
  }
  return waits;
}

export function indicators(data: IndicatorData, months: string[], supervisorId?: string): Indicator[] {
  const own = <T extends { supervisorId: string }>(rows: T[]) => (supervisorId ? rows.filter((r) => r.supervisorId === supervisorId) : rows);
  const activities = own(data.activities), sessions = own(data.sessions), waits = replyWaits(own(data.messages));
  const approved = new Set(data.approvals.map((a) => `${a.traineeId}_${a.month}`));
  const none = (month: string, note = "لا توجد بيانات"): Point => ({ month, value: null, text: "—", note });

  const perMonth = months.map((month) => {
    const rows = activities.filter((a) => a.month === month && a.status === "approved");
    const trainees = new Set(rows.map((a) => a.traineeId)), total = trainees.size;
    const supervision = rows.filter((a) => isSupervision(a.type));
    const hours = supervision.reduce((n, a) => n + a.hours, 0);
    const met = new Set(supervision.map((a) => a.traineeId)).size;
    const closed = [...trainees].filter((id) => approved.has(`${id}_${month}`)).length;

    const entered = activities.filter((a) => !a.imported && riyadhMonth(a.createdAt) === month);
    const review = median(entered.filter((a) => a.status !== "submitted" && a.reviewedAt > a.createdAt).map((a) => (Date.parse(a.reviewedAt) - Date.parse(a.createdAt)) / HOUR / 24));
    const waiting = entered.filter((a) => a.status === "submitted").length;

    const asked = waits.filter((w) => w.month === month);
    const reply = median(asked.flatMap((w) => (w.hours === null ? [] : [w.hours])));
    const unanswered = asked.filter((w) => w.hours === null).length;

    const held = sessions.filter((s) => s.month === month), absent = held.filter((s) => s.absence).length;
    const share = (part: number, whole: number, note: string): Point =>
      whole ? { month, value: percent(part, whole), text: `${percent(part, whole)}%`, note } : none(month);
    return {
      hours: total ? { month, value: hours / total, text: `${short(hours / total)} ساعة`, note: `${short(hours)} ساعة إشراف، ${total} متدرب` } : none(month),
      coverage: share(met, total, `${met} من ${total} متدرب`),
      review: review === null ? none(month, waiting ? `${waiting} سجل بانتظار المراجعة` : undefined)
        : { month, value: review, text: daysText(review), note: waiting ? `${waiting} سجل بانتظار المراجعة` : "روجعت كل السجلات" },
      reply: reply === null ? none(month, unanswered ? `${unanswered} محادثة بدون رد` : undefined)
        : { month, value: reply, text: hoursText(reply), note: unanswered ? `${unanswered} محادثة بدون رد` : "رُدّ على كل المحادثات" },
      approval: share(closed, total, `${closed} من ${total} متدرب`),
      absence: share(absent, held.length, `${absent} من ${held.length} موعد مسجل`),
    } satisfies Record<IndicatorKey, Point>;
  });
  const of = (key: IndicatorKey, title: string, about: string, axis: string, isPercent = false): Indicator =>
    ({ key, title, about, axis, percent: isPercent, points: perMonth.map((m) => m[key]) });
  return [
    of("hours", "ساعات الإشراف لكل متدرب", "ساعات الإشراف المعتمدة على عدد من لهم ساعات في الشهر", "ساعة"),
    of("coverage", "متدربون أخذوا جلسة إشراف", "ممن لهم ساعات معتمدة في الشهر", "%", true),
    of("review", "زمن مراجعة الساعات", "الوقت الوسيط من تسجيل المتدرب إلى مراجعة المشرف", "يوم"),
    of("reply", "زمن الرد على رسائل المتدربين", "الوقت الوسيط حتى رد المشرف داخل المنصة", "ساعة"),
    of("approval", "اعتماد الشهر", "متدربون اعتمد المشرف شهرهم", "%", true),
    of("absence", "غياب المتدربين", "من المواعيد التي سجلها المشرف على المنصة", "%", true),
  ];
}
