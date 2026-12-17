// The financial clearance document: the same sections as the certificates system's clearance
// (client details, summary of obligations, declaration, signature and stamp) plus its signing log.
import type { Assets } from "@/lib/agreements/templates";
import { CLEARANCE_LOG_LABEL, CLEARANCE_TEXT, type Clearance } from "./model";

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const L = (x: unknown) => `<span dir="ltr" style="unicode-bidi:isolate;white-space:nowrap">${esc(x)}</span>`;
const TZ = "Asia/Riyadh";
const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
/** 5 يناير 2025 for a yyyy-mm-dd day. */
export const dayAr = (day: string) => {
  const m = String(day || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : esc(day);
};
const riyadhDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(iso));
const timeAr = (iso: string) => `${dayAr(riyadhDay(iso))}، ${new Intl.DateTimeFormat("ar-SA-u-nu-latn", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: true }).format(new Date(iso))}`;

/** The document; `screen` drops the signing log (shown on the page before signing). */
export function clearanceHtml(c: Clearance, a: Assets, opts: { screen?: boolean } = {}) {
  const signedOn = c.signedAt ? riyadhDay(c.signedAt) : riyadhDay(new Date().toISOString());
  const row = (k: string, v: string) => `<tr><th>${k}</th><td>${v}</td></tr>`;
  const log = c.log
    .filter((l) => CLEARANCE_LOG_LABEL[l.e])
    .map((l) => {
      const platform = l.e === "created" || l.e === "sent" || l.e === "resent";
      return `<tr><td>${esc(timeAr(l.at))}</td><td>${esc(CLEARANCE_LOG_LABEL[l.e])}</td><td>${platform ? "منصة سلوكيرا" : `${esc(l.who)}<br>${L(l.by)}`}</td><td>${platform ? "" : `${L(l.ua || "")}${l.ip ? `<br>${L(l.ip)}` : ""}`}</td></tr>`;
    })
    .join("");
  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><style>
${a.fontCss}
@page{size:A4;margin:16mm 16mm 18mm}
*{box-sizing:border-box}
body{margin:0;font-family:P,sans-serif;color:#031233;font-size:10.5pt;line-height:1.6;background:#fff}
${opts.screen ? "body{padding:22px}" : ""}
.head{display:flex;justify-content:space-between;align-items:center;margin-bottom:6mm}
.head img{height:17mm}
.head small{color:#5b6478;font-size:8.5pt;text-align:left;line-height:1.5}
h1{text-align:center;font-size:19pt;margin:0 0 1mm}
.no{text-align:center;color:#5b6478;font-size:9pt;margin:0 0 5mm}
h2{font-size:11.5pt;margin:5mm 0 2mm}
table{width:100%;border-collapse:collapse}
th,td{border:1px solid #c9d3ea;padding:5px 9px;text-align:right;vertical-align:middle;font-size:10pt}
.kv th{background:#e8eefb;width:32%;font-weight:700}
p{margin:0 0 2mm;text-align:justify}
p.b{font-weight:700}
.sig{display:flex;justify-content:space-between;align-items:flex-start;margin-top:6mm;gap:10mm}
.sig .me{flex:1.2}
.sig .me img{height:22mm;display:block;margin-top:2mm}
.sig .wait{margin-top:3mm;border:1px dashed #c9d3ea;border-radius:6px;padding:9mm 6mm;color:#5b6478;text-align:center;font-size:9pt}
.sig .st{flex:1;text-align:center}
.sig .st img{height:30mm;margin-top:1mm}
.log{page-break-before:always}
.log h2{text-align:center;font-size:16pt;margin:0 0 1mm}
.log .m{text-align:center;color:#5b6478;font-size:9pt;margin:0 0 5mm}
.log th{background:#e8eefb;font-weight:700}
.log td,.log th{font-size:9pt}
.foot{color:#5b6478;font-size:8.5pt;margin-top:4mm}
</style></head><body>
<div class="head"><img src="${a.logo}" alt="سلوكيرا"><small>شركة حلول سلوك التقنية<br>س.ت 1010636715</small></div>
<h1>مخالصة مالية</h1>
<p class="no">رقم المستند: ${L(c.docNo || "يُصدر عند الإرسال")}</p>
<h2>المعلومات الأولية</h2>
<table class="kv">${row("اسم العميل", esc(c.trainee.name))}${row("رقم الجوال", L(c.trainee.phone))}${row("البريد الإلكتروني", L(c.trainee.email))}</table>
<h2>ملخص الالتزامات المالية</h2>
<table class="kv">${row("البرنامج / الخدمة", esc(c.data.program))}${row("عدد الساعات", esc(c.data.hours))}${row("الإجمالي", L(c.data.total))}${row("تاريخ البدء", dayAr(c.data.start))}${row("تاريخ الإخلاء", dayAr(c.data.clearDate))}</table>
<h2>الإقرار</h2>
${CLEARANCE_TEXT.map((t, i) => `<p${i === 0 ? ' class="b"' : ""}>${esc(t)}</p>`).join("")}
<p>وحُرّر هذا الإقرار بتاريخ ${dayAr(signedOn)}.</p>
<div class="sig">
  <div class="me"><b>المُقِر:</b> ${esc(c.trainee.name)}<br><b>التوقيع:</b>${c.signature ? `<img src="${esc(c.signature)}" alt="التوقيع">` : `<div class="wait">بانتظار توقيع المتدرب</div>`}</div>
  <div class="st"><b>منصة سلوكيرا</b><br><img src="${a.stamp}" alt=""></div>
</div>
${opts.screen ? "" : `<section class="log"><h2>سجل التوقيع الإلكتروني</h2><p class="m">مستند رقم ${L(c.docNo || "")} · ${esc(c.data.program)}</p>
<table><tr><th>التاريخ والوقت</th><th>الإجراء</th><th>بواسطة</th><th>الجهاز</th></tr>${log}</table>
<p class="foot">وُقّعت هذه المخالصة إلكترونيًا عبر منصة الإشراف في سلوكيرا: فتح المتدرب رابط التوقيع الخاص المرسل إلى بريده ${L(c.trainee.email)}، ثم أقرّ بالاطلاع والموافقة ورسم توقيعه بيده على الشاشة.</p></section>`}
</body></html>`;
}
