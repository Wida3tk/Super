import { isSettled, isWork, MAX_SESSION_HOURS, overlaps, round2, rowPrint, span, workKey, type ExistingHour } from "@/lib/hoursAgent/plan";

/** Approved sessions the supervisor is asked about: one question for the rows that raise it. */
export type CheckRow = ExistingHour & { sessionId?: string; supervisorId?: string; description?: string };
export type CheckKind = "repeat" | "overlap" | "long";
export type HourCheck<T extends CheckRow = CheckRow> = { key: string; kind: CheckKind; date: string; rows: T[] };

const isSupervision = (type: string) => type.startsWith("supervision_");
const byTime = (a: CheckRow, b: CheckRow) => (a.startTime || "").localeCompare(b.startTime || "") || a.id.localeCompare(b.id);

/**
 * The same doubts the administration sees, grouped so that each can be answered.
 * Rows confirmed together stay settled until one of them changes.
 */
export function hourChecks<T extends CheckRow>(all: T[], confirmed: string[][] = []): HourCheck<T>[] {
  const rows = all.filter((row) => row.status === "approved");
  const checks: HourCheck<T>[] = [];
  const add = (kind: CheckKind, list: T[]) => {
    if (isSettled(list, confirmed)) return;
    const sorted = [...list].sort(byTime);
    checks.push({ key: sorted.map(rowPrint).join("~"), kind, date: sorted[0].date, rows: sorted });
  };

  const sessions = new Map<string, T[]>();
  for (const row of rows.filter((item) => isSupervision(item.activityType))) {
    const key = `${row.date}|${row.format || "individual"}|${Number(row.duration).toFixed(2)}`;
    sessions.set(key, [...(sessions.get(key) || []), row]);
  }
  for (const list of sessions.values()) if (list.length > 1) add("repeat", list);

  const days = new Map<string, T[]>();
  for (const row of rows.filter((item) => isWork(item.activityType))) days.set(row.date, [...(days.get(row.date) || []), row]);
  for (const day of days.values()) {
    // Sessions that touch in time, directly or through another one, are one question.
    let current: T[] = [];
    let end = -1;
    const clusters: T[][] = [];
    for (const row of day.filter((item) => span(item)).sort((a, b) => span(a)!.start - span(b)!.start)) {
      const at = span(row)!;
      if (current.length && at.start < end) current.push(row);
      else { current = [row]; clusters.push(current); end = -1; }
      end = Math.max(end, at.end);
    }
    for (const list of clusters) if (list.length > 1) {
      // A pair confirmed earlier is not asked again because of a third session elsewhere in the chain.
      const open = list.filter((row) => list.some((other) => other !== row && overlaps(span(row), span(other)) && !isSettled([row, other], confirmed)));
      if (open.length) add(open.every((row) => workKey(row) === workKey(open[0])) ? "repeat" : "overlap", open);
    }
    const asked = new Set(clusters.filter((list) => list.length > 1).flat().map((row) => row.id));
    day.filter((row) => Number(row.duration) > MAX_SESSION_HOURS && !asked.has(row.id)).forEach((row) => add("long", [row]));
  }
  return checks.sort((a, b) => b.date.localeCompare(a.date));
}

export type Correction = { date: string; startTime?: string; endTime?: string; duration?: number; format?: string };

/** The corrected values of one row, or null when they are not acceptable. */
export function correctedFields(row: CheckRow, input: Correction, today: string) {
  const date = String(input.date || "");
  const day = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date || date < "2015-01-01" || date > today) return null;
  if (isSupervision(row.activityType)) {
    const duration = round2(Number(input.duration));
    if (!(duration > 0 && duration <= MAX_SESSION_HOURS) || !["individual", "group"].includes(String(input.format))) return null;
    return { date, month: date.slice(0, 7), duration, format: String(input.format) };
  }
  const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!clock.test(input.startTime || "") || !clock.test(input.endTime || "") || input.startTime === input.endTime) return null;
  const at = span(input)!;
  const duration = round2((at.end - at.start) / 60);
  if (duration > MAX_SESSION_HOURS) return null;
  return { date, month: date.slice(0, 7), startTime: input.startTime!, endTime: input.endTime!, duration };
}
