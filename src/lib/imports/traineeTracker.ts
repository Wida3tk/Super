import type ExcelJS from "exceljs";
import { scalarCellValue as scalar } from "./cellValue";

/** Reads a trainee's hours tracker (the «Supervisee Information» and «Month n» sheets). */
export type TrackerActivity = {
  sourceMonth: number; sourceRow: number; date: string; startTime: string; endTime: string; duration: number;
  activityType: string; setting: string; format: string; observedWithClient: string; description: string;
};

/** Thrown as `Error(code)`: the file is a tracker, but it cannot be used as it is. */
export const TRACKER_ERRORS = ["UNSUPPORTED_TRACKER_FILE", "MISSING_TRAINEE_INFORMATION", "NO_VALID_ACTIVITIES"];

const TYPE_MAP: Record<string, string> = {
  "Direct (With Client)": "direct",
  "Indirect (Without Client)": "indirect",
  "Supervision (Direct)": "supervision_direct",
  "Supervision (Indirect)": "supervision_indirect",
};

function textValue(value: ExcelJS.CellValue) {
  return String(scalar(value) || "").trim();
}

function labeledValue(
  sheet: ExcelJS.Worksheet,
  labels: string[],
): ExcelJS.CellValue | null {
  const normalizedLabels = labels.map((label) => label.toLowerCase());
  for (let rowNumber = 1; rowNumber <= Math.min(sheet.rowCount, 30); rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    for (let column = 1; column <= Math.min(row.cellCount || 10, 10); column += 1) {
      const label = textValue(row.getCell(column).value).toLowerCase();
      if (!normalizedLabels.some((candidate) => label.includes(candidate))) continue;
      for (let valueColumn = column + 1; valueColumn <= Math.min(column + 2, 10); valueColumn += 1) {
        const value = row.getCell(valueColumn).value;
        if (textValue(value)) return value;
      }
    }
  }
  return null;
}

function dateValue(value: unknown) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(Date.UTC(1899, 11, 30) + value * 86400000)
      .toISOString()
      .slice(0, 10);
  }
  const text = String(value || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const dotted = text.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (dotted) {
    return `${dotted[3]}-${dotted[2].padStart(2, "0")}-${dotted[1].padStart(2, "0")}`;
  }
  const slashed = text.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
  if (slashed) {
    return `${slashed[3]}-${slashed[2].padStart(2, "0")}-${slashed[1].padStart(2, "0")}`;
  }
  const parsed = new Date(text);
  if (Number.isFinite(parsed.getTime())) return parsed.toISOString().slice(0, 10);
  return "";
}

function timeValue(value: unknown) {
  if (value instanceof Date) {
    return `${String(value.getUTCHours()).padStart(2, "0")}:${String(value.getUTCMinutes()).padStart(2, "0")}`;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const minutes = Math.round(value * 24 * 60);
    return `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  }
  return String(value || "").trim().slice(0, 5);
}

/** Everything the tracker holds; name, email and start date may be empty. */
export function readTraineeTracker(workbook: ExcelJS.Workbook) {
  const infoSheet = workbook.getWorksheet("Supervisee Information");
  if (!infoSheet) {
    throw new Error("UNSUPPORTED_TRACKER_FILE");
  }
  const name = textValue(
    labeledValue(infoSheet, ["اسم المتدرب", "supervisee name", "trainee name"])
      || infoSheet.getCell("C5").value
      || infoSheet.getCell("B2").value,
  );
  const email = textValue(
    labeledValue(infoSheet, ["البريد الإلكتروني", "البريد الالكتروني", "email"])
      || infoSheet.getCell("C6").value
      || infoSheet.getCell("B3").value,
  ).toLowerCase();
  let startDate = dateValue(
    scalar(
      labeledValue(infoSheet, ["بداية الخبرة", "تاريخ بدء الإشراف", "supervision start", "start date"])
        || infoSheet.getCell("C10").value
        || infoSheet.getCell("B5").value,
    ),
  );
  if (!startDate) {
    const firstMonth = workbook.getWorksheet("Month 1");
    const overview = workbook.getWorksheet("Activity Overview");
    startDate = dateValue(
      scalar(firstMonth?.getCell("C4").value || overview?.getCell("C6").value),
    );
  }
  const activities: TrackerActivity[] = [];
  // Rows with a date and hours but no activity type: they cannot be counted.
  const untyped: { date: string; duration: number }[] = [];
  for (let month = 1; month <= 20; month += 1) {
    const sheet = workbook.getWorksheet(`Month ${month}`);
    if (!sheet) continue;
    for (let rowNumber = 10; rowNumber <= Math.min(sheet.rowCount, 1000); rowNumber += 1) {
      const row = sheet.getRow(rowNumber);
      const activityType = TYPE_MAP[String(scalar(row.getCell(6).value) || "").trim()];
      const duration = Number(scalar(row.getCell(10).value));
      const date = dateValue(scalar(row.getCell(2).value));
      if (!date || !Number.isFinite(duration) || duration <= 0) continue;
      if (!activityType) { untyped.push({ date, duration }); continue; }
      activities.push({
        sourceMonth: month,
        sourceRow: rowNumber,
        date,
        startTime: timeValue(scalar(row.getCell(4).value)),
        endTime: timeValue(scalar(row.getCell(5).value)),
        duration,
        activityType,
        setting: String(scalar(row.getCell(7).value) || "").trim(),
        format: String(scalar(row.getCell(8).value) || "").trim(),
        observedWithClient: String(scalar(row.getCell(9).value) || "").trim(),
        description: String(scalar(row.getCell(11).value) || "").trim(),
      });
    }
  }
  return { name, email, startDate, activities, untyped };
}

export function parseTraineeTracker(workbook: ExcelJS.Workbook) {
  const tracker = readTraineeTracker(workbook);
  if (!tracker.name || !tracker.email.includes("@") || !tracker.startDate) throw new Error("MISSING_TRAINEE_INFORMATION");
  if (!tracker.activities.length) throw new Error("NO_VALID_ACTIVITIES");
  return tracker;
}
