import { createHash } from "crypto";
import type ExcelJS from "exceljs";
import { normalizeIdentityEmail, normalizeIdentityPhone } from "@/lib/identity/normalize";
import { isHistoricalImportDate } from "./dateValidation";
import { scalarCellValue } from "./cellValue";
import { workbookDate, workbookMonth } from "./workbookDates";
import { suggestGroupMonth, suggestSessionDate } from "./dateSuggestions";

/** Reads a supervisor's hours workbook: one sheet per trainee, month groups of dated sessions. */
export type ImportedHour = {
  sourceMonth: number;
  sourceRow: number;
  date: string;
  duration: number;
  format: "individual" | "group";
  correction?: { originalDate: string; originalMonth: string; dateCell: string; monthCell: string };
};

export type ParsedTrainee = {
  sheet: string;
  name: string;
  email: string;
  phone: string;
  license: "QASP-S" | "QBA";
  hours: ImportedHour[];
  ignoredFutureRecords: number;
  dateIssues: DateIssue[];
};
export type DateIssue = {
  sheet: string; cell: string; monthCell: string; date: string; expectedMonth: string;
  /** What the supervisor typed, and a date the admin can accept in review. */
  raw?: string; suggestion?: string; monthSuggestion?: string;
  /** Hours on the row, so an unresolved row can be handed to the supervisor. */
  individual?: number; group?: number;
};
export const correctionKey = (sheet: string, cell: string) => JSON.stringify([sheet, cell]);
export type Corrections = { months: Map<string, string>; dates: Map<string, string> };

const text = (value: ExcelJS.CellValue) => {
  value = scalarCellValue(value) as ExcelJS.CellValue;
  if (value == null) return "";
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : "";
  if (typeof value === "object") {
    if ("result" in value) return text(value.result as ExcelJS.CellValue);
    if ("text" in value) return String(value.text || "").trim();
    if ("richText" in value) return value.richText.map((part) => part.text).join("").trim();
  }
  return String(value).trim();
};

export const email = (value: ExcelJS.CellValue | unknown) => normalizeIdentityEmail(text(value as ExcelJS.CellValue));

function sheetPhone(sheet: ExcelJS.Worksheet) {
  for (let row = 1; row <= Math.min(sheet.rowCount, 15); row += 1) {
    for (let column = 1; column <= Math.min(sheet.columnCount, 20); column += 1) {
      const label = text(sheet.getCell(row, column).value).replace(/\s/g, "");
      if (!/(رقم)?(الجوال|الهاتف|الموبايل)/.test(label)) continue;
      for (let candidate = column + 1; candidate <= Math.min(column + 3, sheet.columnCount); candidate += 1) {
        const phone = normalizeIdentityPhone(text(sheet.getCell(row, candidate).value));
        if (phone) return phone;
      }
    }
  }
  return normalizeIdentityPhone(text(sheet.getCell(6, 11).value));
}

function normalizeLicense(value: ExcelJS.CellValue): "QASP-S" | "QBA" {
  return text(value).toUpperCase().includes("QASP") ? "QASP-S" : "QBA";
}

function number(value: ExcelJS.CellValue) {
  const raw = value && typeof value === "object" && "result" in value ? value.result : value;
  if (raw instanceof Date) return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 16 ? parsed : 0;
}

function parseHours(sheet: ExcelJS.Worksheet, today: string, date1904: boolean, corrections: Corrections, used: Set<string>) {
  const rows: ImportedHour[] = [];
  const dateIssues: DateIssue[] = [];
  let ignoredFutureRecords = 0;
  for (const blockRow of [20, 33, 46, 59, 72]) {
    const starts: Array<{ month: number; column: number }> = [];
    sheet.getRow(blockRow).eachCell({ includeEmpty: false }, (cell, column) => {
      if (cell.isMerged && cell.master.address !== cell.address) return;
      const month = Number(text(cell.value));
      if (Number.isInteger(month) && month >= 1 && month <= 20) starts.push({ month, column });
    });
    starts.sort((a, b) => a.column - b.column);
    for (let index = 0; index < starts.length; index += 1) {
      const start = starts[index];
      const monthCell = sheet.getCell(blockRow + 1, start.column);
      // The template links month titles to the summary row. Excel's saved
      // formula result can be missing; resolve only a simple same-sheet link.
      const reference = /^\$?[A-Z]{1,3}\$?[1-9]\d{0,6}$/i.test(monthCell.formula || "")
        ? monthCell.formula.replace(/\$/g, "") : "";
      const originalMonth = workbookMonth(reference ? sheet.getCell(reference).value : monthCell.value, date1904);
      const monthKey = correctionKey(sheet.name, monthCell.address);
      const expectedMonth = corrections.months.get(monthKey) ?? originalMonth;
      const endColumn = (starts[index + 1]?.column || sheet.columnCount + 1) - 1;
      let individualColumn = 0;
      let groupColumn = 0;
      for (let column = start.column; column <= endColumn; column += 1) {
        const cell = sheet.getCell(blockRow + 2, column);
        if (cell.isMerged && cell.master.address !== cell.address) continue;
        const label = text(cell.value).replace(/\s/g, "");
        if (label.includes("فردي")) individualColumn = column;
        if (label.includes("جماعي")) groupColumn = column;
      }
      // Table 10 of the shared template has no "individual"/"group" headings.
      // Its total row still sums exactly those two columns, in that order.
      if (!individualColumn && !groupColumn) {
        const sums: number[] = [];
        for (let column = start.column; column <= endColumn; column += 1) {
          const cell = sheet.getCell(blockRow + 10, column);
          if (cell.isMerged && cell.master.address !== cell.address) continue;
          if (/^SUM\(/i.test(cell.formula || "")) sums.push(column);
        }
        if (sums.length === 2) [individualColumn, groupColumn] = sums;
      }
      for (let offset = 0; offset < 7; offset += 1) {
        const row = blockRow + 3 + offset;
        const individual = individualColumn ? number(sheet.getCell(row, individualColumn).value) : 0;
        const group = groupColumn ? number(sheet.getCell(row, groupColumn).value) : 0;
        if (!individual && !group) continue;
        const dateCell = sheet.getCell(row, start.column);
        const originalDate = workbookDate(dateCell.value, date1904);
        const dateKey = correctionKey(sheet.name, dateCell.master.address);
        const date = corrections.dates.get(dateKey) ?? originalDate;
        if (corrections.months.has(monthKey)) used.add(`m${monthKey}`);
        if (corrections.dates.has(dateKey)) used.add(`d${dateKey}`);
        if (!date || !expectedMonth || date.slice(0, 7) !== expectedMonth) {
          const raw = dateCell.value instanceof Date ? date : text(dateCell.value);
          dateIssues.push({
            sheet: sheet.name, cell: dateCell.master.address, monthCell: monthCell.address, date, expectedMonth,
            raw, suggestion: suggestSessionDate(raw, expectedMonth, today) || undefined,
            monthSuggestion: suggestGroupMonth(date, expectedMonth, today) || undefined,
            individual, group,
          });
          continue;
        }
        if (!isHistoricalImportDate(date, today)) {
          ignoredFutureRecords += Number(Boolean(individual)) + Number(Boolean(group));
          continue;
        }
        const correction = originalDate !== date || originalMonth !== expectedMonth
          ? { originalDate, originalMonth, dateCell: dateCell.master.address, monthCell: monthCell.address } : undefined;
        if (individual) rows.push({ sourceMonth: start.month, sourceRow: row, date, duration: individual, format: "individual", correction });
        if (group) rows.push({ sourceMonth: start.month, sourceRow: row, date, duration: group, format: "group", correction });
      }
    }
  }
  return { rows, ignoredFutureRecords, dateIssues };
}

export function sourceId(supervisorId: string, traineeEmail: string, row: ImportedHour) {
  const key = ["supervisor-hours-v1", supervisorId, traineeEmail, row.sourceMonth, row.sourceRow, row.format].join("|");
  return `suphrs_${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
}

const MASTER_SHEET = "لوحة المعلومات الرئيسية";
const OTHER_SHEETS = new Set(["تعليمات الاستخدام", MASTER_SHEET, "اسم المتدرب | للنسخ"]);

/** Null when this is not a supervisor workbook. */
export function supervisorWorkbookOwner(workbook: ExcelJS.Workbook) {
  const master = workbook.getWorksheet(MASTER_SHEET);
  if (!master) return null;
  return {
    name: text(master.getCell("E2").value) || text(master.getCell("F2").value),
    email: email(master.getCell("E3").value) || email(master.getCell("F3").value),
  };
}

export function parseSupervisorWorkbook(workbook: ExcelJS.Workbook, today: string, corrections: Corrections, used: Set<string>): ParsedTrainee[] {
  return workbook.worksheets
    .filter((sheet) => !OTHER_SHEETS.has(sheet.name))
    .map((sheet) => {
      const parsedHours = parseHours(sheet, today, workbook.properties.date1904 === true, corrections, used);
      return {
        sheet: sheet.name,
        name: text(sheet.getCell(3, 11).value),
        email: email(sheet.getCell(4, 11).value),
        phone: sheetPhone(sheet),
        license: normalizeLicense(sheet.getCell(5, 11).value),
        hours: parsedHours.rows,
        ignoredFutureRecords: parsedHours.ignoredFutureRecords,
        dateIssues: parsedHours.dateIssues,
      };
    })
    .filter((item) => item.name && item.email.includes("@"));
}
