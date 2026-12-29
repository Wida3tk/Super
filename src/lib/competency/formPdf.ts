import "server-only";
import fs from "node:fs";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { FIELDWORK_HOURS, signatureDay, type Assessment, type Signature } from "./model";

const ASSET_DIR = path.join(process.cwd(), "src/lib/competency/assets");
export const competencyAsset = (name: string) => fs.readFileSync(path.join(ASSET_DIR, name));

const INK = rgb(0.07, 0.07, 0.07);
/** MM/DD/YYYY, the way the form asks for dates. */
const parts = (d?: string) => { const [y = "", m = "", day = ""] = String(d || "").slice(0, 10).split("-"); return { y, m, day }; };
const us = (d?: string) => { const { y, m, day } = parts(d); return y && m && day ? `${m}/${day}/${y}` : ""; };

/**
 * QABA's own «ABAT Applicant Fieldwork Verification Form», filled on its lines. Positions are in
 * points from the top left of each page (612 × 792); a value that is too long shrinks to its line.
 */
export async function fieldworkFormPdf(a: Pick<Assessment, "intake" | "verification">, clinicalSignature?: Buffer | null) {
  const pdf = await PDFDocument.load(competencyAsset("fieldwork-form.pdf"));
  const roman = await pdf.embedFont(StandardFonts.TimesRoman);
  const italic = await pdf.embedFont(StandardFonts.TimesRomanItalic);
  const [first, second] = pdf.getPages();
  const write = (page: PDFPage, text: string, x: number, y: number, width: number, size = 11, font: PDFFont = roman) => {
    if (!text) return;
    let s = size;
    while (s > 5 && font.widthOfTextAtSize(text, s) > width) s -= 0.25;
    page.drawText(text, { x, y: page.getHeight() - y, size: s, font, color: INK });
  };
  const tick = (page: PDFPage, x: number, y: number) =>
    page.drawSvgPath("M0 5 L4 9 L12 0", { x, y: page.getHeight() - y + 9, borderColor: INK, borderWidth: 1.6 });

  const v = a.verification || {};
  write(first, String(a.intake?.nameEn || ""), 228, 283, 164, 12);
  write(first, `${FIELDWORK_HOURS.direct} hours`, 382, 365, 180);
  write(first, `${FIELDWORK_HOURS.supervised} hours`, 382, 412, 180);
  write(first, `${FIELDWORK_HOURS.total} hours`, 382, 460, 180);
  const period = (d: string | undefined, x: [number, number, number]) => {
    const { y, m, day } = parts(d);
    write(first, m, x[0], 548, 16); write(first, day, x[1], 548, 16); write(first, y, x[2], 548, 28);
  };
  period(v.periodStart, [218, 244.5, 272]);
  period(v.periodEnd, [464, 490.5, 518.5]);

  const e = v.evaluator;
  if (e) {
    for (const y of [659, 686, 714]) tick(first, 66, y);
    for (const y of [22.5, 50, 105]) tick(second, 66, y);
    write(second, e.name, 64, 167.5, 220, 12);
    write(second, e.name, 180, 188, 172, 14, italic);
    write(second, us(signatureDay(e.signedAt)), 94, 209, 88);
    write(second, e.credential, 320, 229.5, 92);
    write(second, e.board, 275, 250, 138);
    write(second, e.number, 225, 270.5, 186);
    write(second, us(e.expiresAt), 262, 291.5, 150);
    write(second, e.email, 157, 312, 82, 10);
    write(second, e.phone || "", 338, 312, 106);
  }
  const c: Signature | undefined = v.clinical;
  if (c) {
    write(second, c.name, 84.8, 396.6, 190, 14);
    if (clinicalSignature) second.drawImage(await pdf.embedPng(clinicalSignature), { x: 192, y: second.getHeight() - 428.2, width: 135, height: 24.2 });
    else write(second, c.name, 180, 415, 170, 14, italic);
    write(second, us(signatureDay(c.signedAt)), 400, 416.8, 82, 10.6);
    write(second, c.credential, 340, 436.8, 74, 10.6);
    write(second, c.board, 300, 457, 114, 10.6);
    write(second, c.number, 260, 477.5, 152, 10.6);
    write(second, us(c.expiresAt), 98.8, 519.5, 146, 10.6);
    write(second, c.email, 155, 540, 88, 9);
    write(second, c.phone || "", 345, 540, 116);
  }
  pdf.setTitle("ABAT Applicant Fieldwork Verification Form");
  return Buffer.from(await pdf.save());
}
