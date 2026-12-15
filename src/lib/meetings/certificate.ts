import "server-only";
import { htmlToPdf, loadAssets } from "@/lib/agreements/pdf";
import { arabicDate, CERTIFICATE_HOURS } from "./model";

export type CertificateData = { number: string; supervisorName: string; title: string; date: string };

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * Attendance certificate. Provisional layout until the approved template arrives: the variables
 * are the training title, its date and the supervisor's name; the hours are fixed at 0.5.
 */
export function certificateHtml(c: CertificateData) {
  const a = loadAssets();
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
${a.fontCss}
@page{size:A4 landscape;margin:0}
*{box-sizing:border-box}html,body{margin:0;font-family:P,sans-serif;color:#001442}
.page{width:297mm;height:210mm;padding:14mm;background:#fff}
.frame{height:100%;border:2.5mm solid #0d40fc;border-radius:6mm;padding:12mm 18mm;display:flex;flex-direction:column;align-items:center;text-align:center;position:relative;outline:0.6mm solid #b9c8ff;outline-offset:-5mm}
.logo{height:20mm}
h1{font-size:30pt;margin:8mm 0 2mm;font-weight:700;letter-spacing:.5pt}
.lead{font-size:14pt;color:#55627a;margin:0}
.name{font-size:28pt;font-weight:700;color:#0d40fc;margin:7mm 0 4mm;border-bottom:.5mm solid #dbe3ff;padding:0 14mm 3mm}
.body{font-size:14pt;line-height:1.9;margin:0;max-width:210mm}
.body b{color:#001442}
.foot{margin-top:auto;width:100%;display:flex;justify-content:space-between;align-items:flex-end;font-size:10.5pt;color:#55627a}
.stamp{height:30mm;opacity:.95}
.num{direction:ltr}
</style></head><body><div class="page"><div class="frame">
<img class="logo" src="${a.logo}" alt="">
<h1>شهادة حضور</h1>
<p class="lead">تشهد منصة سلوكيرا بأن</p>
<div class="name">${esc(c.supervisorName)}</div>
<p class="body">قد حضر اللقاء التدريبي <b>«${esc(c.title)}»</b><br>المنعقد عن بُعد بتاريخ <b>${esc(arabicDate(c.date))}</b>، بواقع <b>${CERTIFICATE_HOURS === 0.5 ? "نصف ساعة" : `${CERTIFICATE_HOURS} ساعة`}</b> تدريبية.</p>
<div class="foot"><div>رقم الشهادة<br><span class="num">${esc(c.number)}</span></div><img class="stamp" src="${a.stamp}" alt=""><div>واجهة الإشراف الموحدة<br>سلوكيرا</div></div>
</div></div></body></html>`;
}

export const certificatePdf = (c: CertificateData) => htmlToPdf(certificateHtml(c));
export const certificateFileName = (c: CertificateData) => `شهادة-حضور-${c.date}-${c.supervisorName.replace(/\s+/g, "-")}.pdf`;
