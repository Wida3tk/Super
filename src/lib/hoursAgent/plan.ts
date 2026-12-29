import type { TrackerActivity } from "@/lib/imports/traineeTracker";
import type { ImportedHour } from "@/lib/imports/supervisorWorkbook";

/**
 * What the hours agent does with one trainee's rows from a Drive file: add the
 * clearly missing ones, and list everything doubtful for the administration.
 * It never changes or removes an hour that is already in the system.
 */
export type ExistingHour = {
  id: string; date: string; startTime?: string; endTime?: string; duration: number;
  activityType: string; format?: string | null; status: string;
  /** The supervisor already corrected or excluded this row, so the file is no longer compared with it. */
  answered?: boolean;
};
export type ReviewKind = "repeat" | "long" | "mismatch" | "overlap" | "locked" | "changed" | "same_day" | "older" | "undated" | "future" | "other_supervisor" | "untyped";
export type ReviewItem = { key: string; kind: ReviewKind; date: string; hours: number; detail: string };
export type Plan<T> = { add: T[]; review: ReviewItem[] };

/** Hours before this day were reconciled by hand; the agent only reports differences there. */
export const AGENT_START = "2026-12-01";
export const MAX_SESSION_HOURS = 12;

/** The current and previous month, never before the agent's start. */
export function windowStart(today: string) {
  const [year, month] = today.split("-").map(Number);
  const previous = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 10);
  return previous > AGENT_START ? previous : AGENT_START;
}

const minutes = (time?: string) => {
  const match = /^(\d{1,2}):(\d{2})/.exec(time || "");
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};
/** Start and end in minutes; a session past midnight ends on the next day. */
export function span(row: { startTime?: string; endTime?: string }) {
  const start = minutes(row.startTime);
  const end = minutes(row.endTime);
  return start === null || end === null ? null : { start, end: end <= start ? end + 1440 : end };
}
export const overlaps = (a: ReturnType<typeof span>, b: ReturnType<typeof span>) => !!a && !!b && a.start < b.end && b.start < a.end;
export const isWork = (type: string) => type === "direct" || type === "indirect";
const times = (row: { startTime?: string; endTime?: string }) => row.startTime && row.endTime ? `من ${row.startTime} إلى ${row.endTime}` : "";
export const round2 = (n: number) => Math.round(n * 100) / 100;

/** Identifies a row as it was when the supervisor confirmed it; any later change asks again. */
export const rowPrint = (row: ExistingHour) => [row.id, row.date, row.startTime || "", row.endTime || "", round2(Number(row.duration)), row.activityType, row.format || ""].join("|");
/** True when the supervisor confirmed exactly these rows together. */
export const isSettled = (rows: ExistingHour[], confirmed: string[][]) => confirmed.some((prints) => rows.every((row) => prints.includes(rowPrint(row))));

export function workKey(row: { date: string; startTime?: string; endTime?: string; activityType: string; duration: number }) {
  const at = span(row);
  return at ? `${row.date}|${at.start}|${at.end}|${row.activityType}` : `${row.date}|${row.duration.toFixed(2)}|${row.activityType}`;
}
function counter(keys: string[]) {
  const counts = new Map<string, number>();
  keys.forEach((key) => counts.set(key, (counts.get(key) || 0) + 1));
  return counts;
}

type Options = {
  today: string;
  lockedMonths: Set<string>;
  /** Rows the agent added before: when one is gone, someone removed it on purpose. */
  addedBefore: Set<string>;
};

export function planWork(rows: TrackerActivity[], existing: ExistingHour[], idOf: (row: TrackerActivity) => string, options: Options): Plan<TrackerActivity> {
  const from = windowStart(options.today);
  // A rejected session still counts as known, so the file cannot bring it back.
  const recorded = existing.filter((row) => isWork(row.activityType));
  const system = recorded.filter((row) => row.status !== "rejected");
  const ids = new Set(existing.map((row) => row.id));
  const remaining = counter(recorded.map(workKey));
  const known = new Set(remaining.keys());
  const file = rows.filter((row) => isWork(row.activityType) && row.date <= options.today && row.date >= "2015-01-01");
  const take = (row: TrackerActivity) => {
    const key = workKey(row);
    const left = remaining.get(key) || 0;
    if (left) remaining.set(key, left - 1);
    return left > 0;
  };
  // Rows with a known id first, so an identical neighbour cannot claim their match.
  const unknown = file.filter((row) => { if (!ids.has(idOf(row))) return true; take(row); return false; });
  const missing = unknown.filter((row) => !take(row) && !options.addedBefore.has(idOf(row)));

  const add: TrackerActivity[] = [];
  const review: ReviewItem[] = [];
  const flag = (row: TrackerActivity, kind: ReviewKind, detail: string) =>
    review.push({ key: `${kind}_${idOf(row)}`, kind, date: row.date, hours: round2(row.duration), detail });
  const current = missing.filter((row) => row.date >= from);
  const repeated = counter(current.map(workKey));
  for (const row of current) {
    const at = span(row);
    const key = workKey(row);
    if (options.lockedMonths.has(row.date.slice(0, 7))) flag(row, "locked", `${times(row)}، الشهر مقفل`);
    else if (known.has(key) || (repeated.get(key) || 0) > 1) flag(row, "repeat", `${times(row)}، مكتوبة أكثر من مرة`);
    else if (row.duration > MAX_SESSION_HOURS) flag(row, "long", times(row));
    else if (!at || Math.abs((at.end - at.start) / 60 - row.duration) > 0.05) flag(row, "mismatch", at ? `${times(row)}، والمدة لا تطابق الوقت` : "بدون وقت بداية ونهاية");
    else {
      const clash = [...system, ...current.filter((other) => other !== row)].find((other) => other.date === row.date && overlaps(at, span(other)));
      if (clash) flag(row, "overlap", `${times(row)}، تتداخل مع جلسة ${times(clash)}`);
      else add.push(row);
    }
  }
  const older = missing.filter((row) => row.date < from);
  if (older.length) {
    const hours = round2(older.reduce((sum, row) => sum + row.duration, 0));
    const dates = older.map((row) => row.date).sort();
    review.push({ key: `older_${older.length}_${hours}`, kind: "older", date: dates[0], hours, detail: `${older.length} جلسة في الملف غير موجودة في النظام، آخرها ${dates[dates.length - 1]}` });
  }
  return { add, review };
}

export function planSupervision(rows: ImportedHour[], existing: ExistingHour[], idOf: (row: ImportedHour) => string, options: Options): Plan<ImportedHour> {
  const from = windowStart(options.today);
  // A rejected session still counts as known, so the file cannot bring it back.
  const recorded = existing.filter((row) => row.activityType.startsWith("supervision_"));
  const system = recorded.filter((row) => row.status !== "rejected");
  const byId = new Map(recorded.map((row) => [row.id, row]));
  const print = (row: { date: string; duration: number; format?: string | null }) => `${row.date}|${Number(row.duration).toFixed(2)}|${row.format || "individual"}`;
  const file = rows.filter((row) => row.date <= options.today);
  const remaining = counter(recorded.map(print));
  const take = (row: ImportedHour) => {
    const left = remaining.get(print(row)) || 0;
    if (left) remaining.set(print(row), left - 1);
    return left > 0;
  };
  const same = (row: ImportedHour) => { const stored = byId.get(idOf(row)); return !!stored && print(stored) === print(row); };
  file.filter(same).forEach(take);
  const missing = file.filter((row) => !same(row) && !byId.get(idOf(row))?.answered && !take(row) && !options.addedBefore.has(idOf(row)));

  const add: ImportedHour[] = [];
  const review: ReviewItem[] = [];
  const label = (format?: string | null) => format === "group" ? "جماعي" : "فردي";
  const flag = (row: ImportedHour, kind: ReviewKind, detail: string) =>
    review.push({ key: `${kind}_${idOf(row)}`, kind, date: row.date, hours: round2(row.duration), detail });
  const current = missing.filter((row) => row.date >= from);
  const repeated = counter(current.map((row) => `${row.date}|${row.format}`));
  for (const row of current) {
    const stored = byId.get(idOf(row));
    if (options.lockedMonths.has(row.date.slice(0, 7))) flag(row, "locked", `إشراف ${label(row.format)}، الشهر مقفل`);
    else if (stored) flag(row, "changed", `إشراف ${label(row.format)}، مسجلة في النظام ${stored.date} بمدة ${round2(stored.duration)} ساعة`);
    else if ((repeated.get(`${row.date}|${row.format}`) || 0) > 1 || system.some((other) => other.date === row.date && (other.format || "individual") === row.format))
      flag(row, "same_day", `إشراف ${label(row.format)}، توجد جلسة ${label(row.format)} أخرى في اليوم نفسه`);
    else add.push(row);
  }
  const older = missing.filter((row) => row.date < from);
  if (older.length) {
    const hours = round2(older.reduce((sum, row) => sum + row.duration, 0));
    review.push({ key: `older_sup_${older.length}_${hours}`, kind: "older", date: older.map((row) => row.date).sort()[0], hours, detail: `${older.length} جلسة إشراف في ملف المشرف تختلف عن النظام` });
  }
  return { add, review };
}

/** Doubtful work hours already approved in the system, for one trainee. */
export function auditHours(rows: ExistingHour[], today: string, confirmed: string[][] = []): ReviewItem[] {
  const work = rows.filter((row) => isWork(row.activityType) && row.status === "approved");
  const review: ReviewItem[] = [];
  const groups = new Map<string, ExistingHour[]>();
  work.forEach((row) => { if (span(row)) groups.set(workKey(row), [...(groups.get(workKey(row)) || []), row]); });
  for (const [key, same] of groups) if (same.length > 1 && !isSettled(same, confirmed))
    review.push({ key: `repeat_${key}_${same.length}`, kind: "repeat", date: same[0].date, hours: round2(same.slice(1).reduce((sum, row) => sum + row.duration, 0)), detail: `${times(same[0])}، مسجلة ${same.length} مرات` });
  const sessions = new Map<string, ExistingHour[]>();
  rows.filter((row) => row.activityType.startsWith("supervision_") && row.status === "approved")
    .forEach((row) => { const key = `${row.date}|${row.format || "individual"}|${row.duration.toFixed(2)}`; sessions.set(key, [...(sessions.get(key) || []), row]); });
  for (const [key, same] of sessions) if (same.length > 1 && !isSettled(same, confirmed))
    review.push({ key: `repeat_sup_${key}_${same.length}`, kind: "repeat", date: same[0].date, hours: round2(same.slice(1).reduce((sum, row) => sum + row.duration, 0)), detail: `إشراف ${same[0].format === "group" ? "جماعي" : "فردي"}، مسجلة ${same.length} مرات` });
  // Partial overlaps are often many for one trainee, so they are one item with a count.
  const days = new Map<string, ExistingHour[]>();
  work.forEach((row) => { if (span(row)) days.set(row.date, [...(days.get(row.date) || []), row]); });
  const clashing: string[] = [];
  for (const [date, list] of days) for (let i = 0; i < list.length; i += 1)
    if (list.slice(i + 1).some((other) => workKey(other) !== workKey(list[i]) && overlaps(span(list[i]), span(other)) && !isSettled([list[i], other], confirmed))) clashing.push(date);
  if (clashing.length) {
    clashing.sort();
    review.push({ key: `overlaps_${clashing.length}`, kind: "overlap", date: clashing[clashing.length - 1], hours: 0, detail: `${clashing.length} جلسة تتداخل أوقاتها مع جلسة أخرى، آخرها ${clashing[clashing.length - 1]}` });
  }
  work.filter((row) => row.duration > MAX_SESSION_HOURS && !isSettled([row], confirmed)).forEach((row) => review.push({ key: `long_${row.id}`, kind: "long", date: row.date, hours: round2(row.duration), detail: times(row) }));
  rows.filter((row) => row.status === "approved" && row.date > today).forEach((row) => review.push({ key: `future_${row.id}`, kind: "future", date: row.date, hours: round2(row.duration), detail: "تاريخها لم يأتِ بعد" }));
  return review.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Whose tracker is this? Many files have no email, so compare their sessions with
 * what the system holds. Only a clear single match counts.
 */
export function matchByRows(rows: TrackerActivity[], byTrainee: Map<string, ExistingHour[]>): string | null {
  const keys = new Set(rows.filter((row) => isWork(row.activityType)).map(workKey));
  if (keys.size < 20) return null;
  const scores = [...byTrainee].map(([id, list]) => {
    const own = new Set(list.filter((row) => isWork(row.activityType)).map(workKey));
    return { id, score: [...keys].filter((key) => own.has(key)).length / keys.size };
  }).sort((a, b) => b.score - a.score);
  return scores[0]?.score >= 0.8 && (scores[1]?.score || 0) <= 0.5 ? scores[0].id : null;
}

/** From this day hours are written on the platform only, and the Drive files become view only. */
export const LOCK_DAY = "2027-01-01";
/** Files of people without an active account stay open until this day. */
export const LATE_LOCK_DAY = "2027-01-08";
/** The agent stops for good on this day, whatever is left. */
export const AGENT_END = "2027-01-15";

export function shouldLock(today: string, person: { active: boolean } | null) {
  if (today < LOCK_DAY) return false;
  return today >= LATE_LOCK_DAY || !!person?.active;
}
