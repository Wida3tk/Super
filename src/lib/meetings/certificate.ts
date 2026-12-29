import "server-only";
import fs from "node:fs";
import path from "node:path";
import { htmlToPdf } from "@/lib/agreements/pdf";
import { CERTIFICATE_HOURS, englishDate, type CertificateKind } from "./model";

export type CertificateData = { number: string; name: string; title: string; date: string; kind: CertificateKind };

const ASSET_DIR = path.join(process.cwd(), "src/lib/meetings/assets");
const cache = new Map<string, string>();
/** A template file as base64, read once per instance. */
function asset(name: string) {
  let v = cache.get(name);
  if (!v) cache.set(name, (v = fs.readFileSync(path.join(ASSET_DIR, name)).toString("base64")));
  return v;
}
const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * The approved certificate. The backgrounds are exported from the design files (3508 × 2480, A4 at
 * 300 dpi) without the name, title and date; those are drawn here at the design's own positions.
 * EB Garamond stands in for Centaur, which is licensed, in the title.
 */
export function certificateHtml(c: CertificateData) {
  const mm = (px: number) => `${((px * 297) / 3508).toFixed(3)}mm`;
  const face = (family: string, file: string) => `@font-face{font-family:${family};src:url(data:font/woff2;base64,${asset(file)}) format("woff2")}`;
  // Long names and titles shrink so they stay on the line and between the fixed texts.
  const nameSize = 221 * Math.min(1, 28 / c.name.length);
  const titleSize = c.title.length <= 84 ? 131 : c.title.length <= 120 ? 100 : 84;
  return `<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8"><title>${esc(c.title)}</title><style>
${face("Name", "tangerine-700.woff2")}${face("Title", "eb-garamond-600.woff2")}${face("Held", "cardo-700.woff2")}
@page{size:297mm 210mm;margin:0}
*{box-sizing:border-box}html,body{margin:0}
.page{position:relative;width:297mm;height:209.9mm;overflow:hidden}
.page img{position:absolute;inset:0;width:297mm;height:210mm}
.t{position:absolute;display:flex;justify-content:center;text-align:center;white-space:nowrap}
.name{left:${mm(499)};width:${mm(2445)};top:${mm(848)};height:${mm(200)};align-items:flex-end;font:${mm(nameSize)}/1 Name;color:#0c40fb}
.name span{line-height:0;transform:translateY(-.21em)}
.title{left:${mm(504)};width:${mm(2500)};top:${mm(1250)};height:${mm(390)};align-items:center;font:${mm(titleSize)}/1.05 Title;color:#1e222f;white-space:normal;text-wrap:balance}
.held{left:${mm(499)};width:${mm(2445)};top:${mm(1660)};height:${mm(110)};align-items:center;font:${mm(75)}/1 Held;color:#0c40fb}
</style></head><body><div class="page"><img src="data:image/jpeg;base64,${asset(`${c.kind}.jpg`)}" alt="">
<div class="t name"><span>${esc(c.name)}</span></div>
<div class="t title"><span>${esc(c.title)}</span></div>
<div class="t held"><span>Held on ${esc(englishDate(c.date))} | ${CERTIFICATE_HOURS} Learning CEUs</span></div>
</div></body></html>`;
}

export const certificatePdf = (c: CertificateData) => htmlToPdf(certificateHtml(c));
export const certificateFileName = (c: CertificateData) => `Certificate-${c.date}-${c.name.replace(/[^\p{L}]+/gu, "-")}.pdf`;
