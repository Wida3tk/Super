import ExcelJS from "exceljs";
import { expect, it } from "vitest";
import { parseSupervisorWorkbook } from "./supervisorWorkbook";

function table(sheet: ExcelJS.Worksheet, row: number, number: number, headings: boolean) {
  sheet.getCell(row, 23).value = number;
  sheet.getCell(row + 1, 23).value = "سبتمبر 2026";
  sheet.getCell(row + 2, 23).value = "تاريخ الجلسة";
  if (headings) { sheet.getCell(row + 2, 30).value = "فردي"; sheet.getCell(row + 2, 35).value = "جماعي"; }
  sheet.getCell(row + 3, 23).value = "6sep2026"; sheet.getCell(row + 3, 35).value = 1;
  sheet.getCell(row + 4, 23).value = "7sep2026"; sheet.getCell(row + 4, 30).value = 1.5;
  sheet.getCell(row + 10, 30).value = { formula: `SUM(AD${row + 3}:AH${row + 9})`, result: 1.5 };
  sheet.getCell(row + 10, 35).value = { formula: `SUM(AI${row + 3}:AM${row + 9})`, result: 1 };
}

it("reads a month table whose individual and group headings are missing", () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("سارة");
  sheet.getCell(3, 11).value = "سارة";
  sheet.getCell(4, 11).value = "sara@example.test";
  table(sheet, 33, 6, true);
  table(sheet, 46, 10, false);
  const [trainee] = parseSupervisorWorkbook(workbook, "2026-12-28", { months: new Map(), dates: new Map() }, new Set());
  const rows = (month: number) => trainee.hours.filter((row) => row.sourceMonth === month).map((row) => [row.date, row.format, row.duration]);
  expect(rows(10)).toEqual([["2026-09-06", "group", 1], ["2026-09-07", "individual", 1.5]]);
  expect(rows(10)).toEqual(rows(6));
});
