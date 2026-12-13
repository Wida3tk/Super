/** Supervisor availability can be entered for a date range instead of one day at a time. */

export const WEEKDAY_LABELS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"] as const;
export const MAX_RANGE_DAYS = 62;

const isDay = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** Weekdays as 0 (Sunday) … 6 (Saturday); anything else is dropped. Empty means every day. */
export function cleanWeekdays(v: unknown): number[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
}

/**
 * The days from `from` to `to` (inclusive) that fall on the chosen weekdays.
 * `to` may be empty for a single day. Returns null for an invalid or too long range.
 */
export function datesInRange(from: unknown, to: unknown, weekdays: unknown = []): string[] | null {
  if (!isDay(from)) return null;
  const end = to === undefined || to === null || to === "" ? from : to;
  if (!isDay(end) || end < from) return null;
  const start = Date.parse(`${from}T00:00:00Z`);
  const span = Math.round((Date.parse(`${end}T00:00:00Z`) - start) / 86400000) + 1;
  if (span > MAX_RANGE_DAYS) return null;
  const days = cleanWeekdays(weekdays);
  const out: string[] = [];
  for (let i = 0; i < span; i++) {
    const d = new Date(start + i * 86400000);
    if (!days.length || days.includes(d.getUTCDay())) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}
