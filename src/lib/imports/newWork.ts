import { isWork, overlaps, round2, span } from "@/lib/hoursAgent/plan";

type WorkRow = { date: string; startTime?: string; endTime?: string; duration: number; activityType: string };
type StoredRow = WorkRow & { id: string };
export type SkippedWork = {
  /** type: same time, another type · overlap: another time on the same day · repeat: written twice in the file. */
  reason: "type" | "overlap" | "repeat";
  date: string; startTime: string; endTime: string; duration: number; activityType: string;
};

/** The same session, or one that cannot have happened beside it. Without times, the duration decides. */
function clash(a: WorkRow, b: WorkRow) {
  if (a.date !== b.date) return false;
  const [first, second] = [span(a), span(b)];
  return first && second ? overlaps(first, second) : Math.abs(Number(a.duration) - Number(b.duration)) < 0.01;
}
function sameTime(a: WorkRow, b: WorkRow) {
  const [first, second] = [span(a), span(b)];
  return first && second ? first.start === second.start && first.end === second.end : true;
}

/**
 * Work rows of a tracker that are not in the system yet. A row's id changes when its
 * type, duration or place in the file is edited, so the date and time decide as well.
 * Rejected sessions must be in `stored`: the file cannot bring them back.
 */
export function newWork<T extends WorkRow>(rows: T[], stored: StoredRow[], idOf: (row: T) => string) {
  const known = stored.filter((row) => isWork(row.activityType));
  const ids = new Set(stored.map((row) => row.id));
  const add: T[] = [];
  const skipped: SkippedWork[] = [];
  let recorded = 0;
  for (const row of rows.filter((item) => isWork(item.activityType))) {
    if (ids.has(idOf(row))) { recorded += 1; continue; }
    const matches = known.filter((other) => clash(row, other));
    let reason: SkippedWork["reason"];
    if (matches.some((other) => sameTime(row, other) && other.activityType === row.activityType)) { recorded += 1; continue; }
    if (matches.length) reason = matches.some((other) => sameTime(row, other)) ? "type" : "overlap";
    else if (add.some((other) => clash(row, other))) reason = "repeat";
    else { add.push(row); continue; }
    skipped.push({ reason, date: row.date, startTime: row.startTime || "", endTime: row.endTime || "", duration: Number(row.duration), activityType: row.activityType });
  }
  return { add, skipped, recorded, hours: round2(add.reduce((sum, row) => sum + Number(row.duration), 0)) };
}
