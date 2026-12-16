// HTML for the quote and the supervision agreement. Used for the PDF and for the on-screen view.
// The agreement wording is copied verbatim from the signed SignIt template (Nov 2026); only the
// per-trainee values are filled in.
import { isMonthly, LICENSES, LOG_LABEL, SERVICE_LABEL, PUBLIC_LOG_EVENTS, TIER_LABEL, totals, type Offer } from "./model";

export type Assets = { fontCss: string; logo: string; stamp: string };

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const L = (x: unknown) => `<span dir="ltr" style="white-space:nowrap">${esc(x)}</span>`;
const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });

const TZ = "Asia/Riyadh";
export const arDate = (iso: string) =>
  new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", { timeZone: TZ, day: "numeric", month: "long", year: "numeric" }).format(new Date(iso));
export const slashDate = (iso: string) => {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
  return p.replace(/-/g, "/");
};
export const dateTime = (iso: string) =>
  `${slashDate(iso)}، ${new Intl.DateTimeFormat("ar-SA-u-nu-latn", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: true }).format(new Date(iso))}`;

const COMPANY = `<b>شركة حلول سلوك التقنية (منصة سلوكيرا)</b><br>س.ت 1010636715 · الرقم الضريبي 312431406100003<br>الرياض، حي الصحافة، المملكة العربية السعودية`;

export function quoteHtml(o: Offer, a: Assets) {
  const lic = LICENSES[o.pricing.license];
  const t = totals(o.pricing);
  // Only offers made as post-licence say so: older ABAT offers keep the wording they were issued with.
  const post = o.pricing.service === "post_license";
  const hoursText = isMonthly(o.pricing) ? `${o.pricing.hours} ساعة مباشرة شهريًا` : `${o.pricing.hours} ساعة مباشرة`;
  const first = o.trainee.name.split(/\s+/)[0] || o.trainee.name;
  const signed = o.quoteSignature
    ? `<img class="sig" src="${o.quoteSignature}" alt=""><div class="row"><span>${esc(o.trainee.name)}</span><b>${esc(dateTime(o.quoteAcceptedAt!))}</b></div>`
    : `<div class="wait">بانتظار موافقة المتدرب</div>`;
  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
${a.fontCss}
@page{size:A4;margin:0}*{box-sizing:border-box}
:root{--b:#1f3fe0;--ink:#16182b;--mute:#62667e;--line:#e3e6f3;--soft:#f3f5ff}
body{margin:0;font-family:P,sans-serif;color:var(--ink);font-size:12.5px;line-height:1.65;background:#fff}
.pg{width:210mm;min-height:297mm;margin:auto;padding:16mm 16mm 12mm;position:relative;display:flex;flex-direction:column}
.top{display:flex;justify-content:space-between;align-items:flex-start}.top img{height:54px}
.meta{text-align:left;font-size:11.5px;color:var(--mute);line-height:1.7}.meta b{color:var(--ink);font-weight:600}
h1{font-size:27px;margin:22px 0 2px;font-weight:700}
.hi{color:var(--mute);margin:0 0 18px;max-width:150mm}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.card{border:1px solid var(--line);border-radius:12px;padding:12px 14px}
.card h3,.sbox h3{margin:0 0 6px;font-size:11px;color:var(--b);font-weight:600}
.row{display:flex;justify-content:space-between;gap:10px;padding:2px 0}.row span{color:var(--mute)}.row b{font-weight:600;text-align:left}
.hero{margin:14px 0;background:var(--b);color:#fff;border-radius:14px;padding:18px 20px;display:flex;justify-content:space-between;align-items:center;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.hero .big{font-size:34px;font-weight:700;line-height:1}.hero .big small{font-size:14px;font-weight:400;opacity:.85}
.hero .sub{opacity:.85;font-size:12px;margin-top:6px}.hero .side{text-align:left;font-size:12px;line-height:1.5}
table{width:100%;border-collapse:collapse}td,th{padding:8px 4px;border-bottom:1px solid var(--line);text-align:right}
th{font-size:11px;color:var(--mute);font-weight:400}td.n,th.n{text-align:left;white-space:nowrap}
tr.tot td{border-bottom:0;font-weight:700;font-size:15px;padding-top:10px}
.cols{display:grid;grid-template-columns:1.15fr 1fr;gap:12px;margin-top:12px}
ul{margin:0;padding:0 16px 0 0}li{margin:1px 0}
ol{margin:0;padding:0;list-style:none;counter-reset:s}
ol li{counter-increment:s;display:flex;gap:8px;align-items:baseline;margin:3px 0}
ol li::before{content:counter(s);flex:none;width:18px;height:18px;border-radius:50%;background:var(--soft);color:var(--b);font-size:10.5px;font-weight:700;display:grid;place-items:center}
ol li.on::before{background:var(--b);color:#fff}
.sign{display:grid;grid-template-columns:1.4fr 1fr;gap:12px;margin-top:12px}
.sbox{border:1px dashed #b9c1ea;border-radius:12px;padding:10px 14px;min-height:128px}
.sbox .sig{height:54px;display:block;margin:4px 0}.sbox.st{display:flex;flex-direction:column;align-items:center}
.stamp{width:104px;transform:rotate(-8deg)}.small{font-size:10.5px;color:var(--mute)}
.wait{color:var(--mute);font-size:12px;padding:26px 0;text-align:center}
.foot{margin-top:auto;padding-top:12px;font-size:10.5px;color:var(--mute);line-height:1.8}.foot b{color:var(--ink);font-size:12px}
.bar{position:absolute;left:0;right:0;bottom:0;height:8mm;background:var(--b);color:#fff;font-size:10px;display:flex;justify-content:center;gap:22px;align-items:center;direction:ltr;-webkit-print-color-adjust:exact;print-color-adjust:exact}
@media screen{.bar{position:static;height:auto;padding:8px 12px;flex-wrap:wrap;gap:6px 22px}}
@media screen and (max-width:820px){.pg{width:auto;min-height:0;padding:20px 16px 24px}.grid,.cols,.sign{grid-template-columns:1fr}.hero{flex-direction:column;align-items:flex-start;gap:10px}.hero .side{text-align:right}}
</style></head><body><div class="pg">
<div class="top"><img src="${a.logo}" alt="سلوكيرا"><div class="meta">رقم العرض ${L(o.quoteNo)}<br>التاريخ <b>${esc(arDate(o.createdAt))}</b><br>صالح حتى <b>${esc(arDate(o.validUntil + "T12:00:00Z"))}</b></div></div>
<h1>عرض سعر خدمة الإشراف</h1>
<p class="hi">أهلًا ${esc(first)}، ${post ? `يسعدنا مرافقتك في الإشراف المهني بعد حصولك على رخصة ${esc(lic.label)}.` : `يسعدنا مرافقتك في رحلة الحصول على رخصة ${esc(lic.label)}.`} هذا ملخص الخدمة والتكلفة، وبعد موافقتك نجهّز لك اتفاقية الإشراف للتوقيع.</p>
<div class="grid">
<div class="card"><h3>بيانات المتدرب</h3><div class="row"><span>الاسم</span><b>${esc(o.trainee.name)}</b></div><div class="row"><span>الجوال</span><b>${L(o.trainee.phone)}</b></div><div class="row"><span>البريد</span><b>${L(o.trainee.email)}</b></div><div class="row"><span>${post ? "الرخصة" : "الرخصة المستهدفة"}</span><b>${esc(lic.label)}</b></div></div>
<div class="card"><h3>الخدمة</h3>${post ? `<div class="row"><span>نوع الخدمة</span><b>${SERVICE_LABEL.post_license}</b></div>` : ""}<div class="row"><span>رخصة المشرف</span><b>${esc(o.supervisor.credential)}، خبرة ${esc(TIER_LABEL[o.supervisor.tier])}</b></div><div class="row"><span>ساعات الإشراف</span><b>${esc(hoursText)}</b></div><div class="row"><span>مدة الخدمة</span><b>${o.pricing.months} شهرًا</b></div></div>
</div>
<div class="hero"><div><div class="big">${money(t.monthly)} <small>ر.س / شهريًا</small></div><div class="sub">على ${o.pricing.months} قسطًا شهريًا، شاملة ضريبة القيمة المضافة</div></div>
<div class="side">الإجمالي<br><b style="font-size:18px">${money(t.total)} ر.س</b></div></div>
<table><tr><th>البند</th><th class="n">المبلغ</th></tr>
<tr><td>${esc(hoursText)} مع مشرف ${esc(o.supervisor.credential)} على ${o.pricing.months} شهرًا</td><td class="n">${money(t.gross)} ر.س</td></tr>
${o.pricing.discount ? `<tr><td>خصم</td><td class="n">− ${money(o.pricing.discount)} ر.س</td></tr>` : ""}
<tr><td>ضريبة القيمة المضافة 15٪</td><td class="n">${money(t.vat)} ر.س</td></tr>
<tr class="tot"><td>الإجمالي شامل الضريبة</td><td class="n">${money(t.total)} ر.س</td></tr></table>
<div class="cols">
<div class="card"><h3>ماذا تشمل الخدمة</h3>${post
    ? `<ul><li>${esc(hoursText)} مع مشرفك</li><li>تغطية متطلب الإشراف البالغ 5٪ من ساعات عملك الشهرية وفق سياسة QABA</li><li>متابعة ساعاتك الشهرية وتقاريرك في منصة الإشراف</li></ul>`
    : `<ul><li>جلسات إشراف فردية وجماعية</li><li>تقييم كفاءة في البداية ثم كل 90 يومًا</li><li>متابعة ساعاتك وتقاريرك في منصة الإشراف</li><li>شهادة الإشراف بعد إكمال الساعات وسداد الرسوم</li></ul>`}</div>
<div class="card"><h3>الخطوات القادمة</h3><ol><li class="on">توافق على العرض من بوابتك</li><li>توقّع اتفاقية الإشراف</li><li>يوقّع المشرف</li><li>تعتمد الإدارة وتبدأ الجلسات</li></ol></div>
</div>
<div class="sign"><div class="sbox"><h3>موافقة المتدرب</h3>${signed}<div class="small">أقرّ بالاطلاع على عرض السعر والموافقة عليه.</div></div>
<div class="sbox st"><h3>اعتماد منصة سلوكيرا</h3><img class="stamp" src="${a.stamp}" alt=""></div></div>
<div class="foot">${COMPANY}</div>
</div><div class="bar"><span>+966 50 084 0424</span><span>info@sulukera.com</span><span>sulukera.com</span></div></body></html>`;
}

function sigBox(title: string, name: string, image?: string, at?: string) {
  return `<div class="sb"><h4>${title}</h4>${image ? `<img src="${image}" alt="">` : `<div class="wait">بانتظار التوقيع</div>`}<b>${esc(name)}</b><small>${at ? `وقّع في ${esc(dateTime(at))}` : ""}</small></div>`;
}

const agreementCss = (a: Assets) => `${a.fontCss}
@page{size:A4;margin:30mm 18mm 22mm}
body{margin:0;font-family:P,sans-serif;color:#16182b;font-size:12.5px;line-height:1.95;text-align:justify;background:#fff}
.screen{max-width:178mm;margin:auto;padding:20px 16px 40px}.screen .lg{height:46px;display:block;margin-bottom:12px}
h1{text-align:center;font-size:20px;margin:0}.docmeta{text-align:center;color:#62667e;font-size:11px;margin-bottom:10px}
h2{font-size:14px;margin:16px 0 4px;color:#1f3fe0;break-after:avoid}h3{font-size:13px;margin:8px 0 2px;break-after:avoid}
p{margin:0 0 6px}ol{margin:0 0 6px;padding-right:22px}li{margin:0 0 3px;padding-right:4px}
.c{text-align:center;margin-top:18px}
.sigs{display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-top:10px;break-inside:avoid}
.sb{border:1px dashed #b9c1ea;border-radius:10px;padding:8px 10px;text-align:center;display:flex;flex-direction:column;align-items:center;min-height:150px}
.sb h4{margin:0;font-size:11px;color:#1f3fe0}.sb img{height:50px;margin:8px 0 4px;max-width:100%}.sb img.stamp{height:92px;margin:2px 0;transform:rotate(-8deg)}
.sb small{color:#62667e;font-size:10px}.wait{color:#62667e;font-size:11px;padding:22px 0}
.log{break-before:page}.log table{width:100%;border-collapse:collapse;font-size:11px;line-height:1.6}.log td,.log th{border-bottom:1px solid #e3e6f3;padding:7px 5px;text-align:right;vertical-align:top}.log th{color:#62667e;font-weight:400}
.m{color:#62667e;font-size:10.5px}
@media screen and (max-width:640px){.sigs{grid-template-columns:1fr}}
`;

function signaturesBlock(o: Offer, a: Assets) {
  const stampBox = o.approvedAt
    ? `<div class="sb st"><h4>اعتماد منصة سلوكيرا</h4><img class="stamp" src="${a.stamp}" alt=""><small>اعتُمدت في ${esc(dateTime(o.approvedAt))}</small></div>`
    : `<div class="sb st"><h4>اعتماد منصة سلوكيرا</h4><div class="wait">بانتظار الاعتماد</div></div>`;
  return `<div class="sigs">${sigBox("المتدرب", o.trainee.name, o.traineeSignature, o.traineeSignedAt)}${sigBox("المشرف", o.supervisor.name, o.supervisorSignature, o.supervisorSignedAt)}${stampBox}</div>`;
}

function signingLog(o: Offer) {
  const log = o.log
    .filter((l) => PUBLIC_LOG_EVENTS.includes(l.e))
    .map((l) => {
      // Admin actions carry no internal account, device or network details.
      const admin = l.e === "created" || l.e === "approved";
      return `<tr><td>${esc(dateTime(l.at))}</td><td>${esc(LOG_LABEL[l.e] || l.e)}</td><td>${admin ? "منصة سلوكيرا" : `${esc(l.who)}<br>${L(l.by)}`}</td><td>${admin ? "" : `${L(l.ua || "")}${l.ip ? `<br>${L(l.ip)}` : ""}`}</td></tr>`;
    })
    .join("");
  return `<section class="log"><h2>سجل التوقيع</h2><p class="m">رقم الاتفاقية ${L(o.agreementNo)}${o.fingerprint ? ` · بصمة المستند ${L("sha256: " + o.fingerprint.slice(0, 16) + "…")}` : ""}</p>
<table><tr><th>التاريخ والوقت</th><th>الإجراء</th><th>بواسطة</th><th>الجهاز</th></tr>${log}</table>
<p class="m">وُقّعت هذه الاتفاقية إلكترونيًا عبر منصة الإشراف في سلوكيرا. يُسجَّل كل إجراء بوقته وصاحبه وجهازه، وأي تعديل على المستند بعد الاعتماد يغيّر بصمته.</p></section>`;
}

/**
 * The last page of an agreement uploaded by finance: the same signature boxes, stamp and signing log
 * as the built-in template, so the signed copy reads like one made from it.
 */
export function signaturePageHtml(o: Offer, a: Assets) {
  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><style>
${agreementCss(a)}
</style></head><body>
<h1>توقيعات اتفاقية خدمة الإشراف</h1>
<div class="docmeta">رقم الاتفاقية ${L(o.agreementNo)} · ${esc(o.trainee.name)} و${esc(o.supervisor.name)}</div>
<p>يقرّ الموقّعون أدناه بالاطلاع على اتفاقية خدمة الإشراف المرفقة في الصفحات السابقة والموافقة على جميع ما ورد فيها، وأن التوقيع الإلكتروني ملزم.</p>
<p class="c"><b>والله ولي التوفيق،،</b></p>
${signaturesBlock(o, a)}
${signingLog(o)}
</body></html>`;
}

/** The agreement body. `screen` adds an inline logo header (the PDF uses a running header instead). */
export function agreementHtml(o: Offer, a: Assets, opts: { screen?: boolean } = {}) {
  const lic = LICENSES[o.pricing.license];
  const months = o.pricing.months;
  const issued = o.quoteAcceptedAt || o.createdAt;
  const monthly = isMonthly(o.pricing);
  const supHours = monthly ? o.pricing.hours * months : o.pricing.hours;
  const intro = o.pricing.service === "post_license"
    ? `نظرًا لحصول (المتدرب) على رخصة ${lic.label} ورغبته في الحصول على خدمات إشراف مهني بعد الرخصة بواقع ${o.pricing.hours} ساعة إشراف شهريًا مع المشرف، لتغطية متطلب الإشراف البالغ 5% من ساعات العمل الشهرية وفقا لسياسة بورد QABA`
    : monthly
    ? `نظرًا لرغبة (المتدرب) في الحصول على خدمات إشراف مهني بواقع ${o.pricing.hours} ساعة إشراف شهريًا مع المشرف وفقا لسياسة بورد QABA`
    : `نظرًا لرغبة (المتدرب) في الحصول على خدمات إشراف مهني لتغطية متطلبات الإشراف البالغة ${lic.fieldHours} ساعة، ${supHours} ساعة منها مع المشرف لتغطية متطلبات الإشراف البالغة 5% وفقا لسياسة بورد QABA`;
  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
${agreementCss(a)}</style></head><body>${opts.screen ? `<div class="screen"><img class="lg" src="${a.logo}" alt="سلوكيرا">` : ""}
<h1>اتفاقية خدمة الإشراف</h1>
<div class="docmeta">رقم الاتفاقية ${L(o.agreementNo)}</div>
<p>بعون من الله تم إبرام هذا العقد في تاريخ ${L(slashDate(issued))} بين كلًا من:</p>
<ol>
<li><b>منصة سلوكيرا، البريد الإلكتروني</b> ${L("info@sulukera.com")} <b>ورقم جوال</b> ${L("0500840424")} (والذي <b>يشار له لاحقًا</b> بالطرف الأول)</li>
<li>${esc(o.trainee.name)}، رقم الهوية ${L(o.trainee.nationalId || "—")}، البريد الإلكتروني: ${L(o.trainee.email)}، (والذي <b>يشار له لاحقًا</b> المتدرب)</li>
<li>${esc(o.supervisor.name)} (محلل سلوك معتمد ${esc(o.supervisor.credential)}) شهادة رقم (${L(o.supervisor.licenseNo || "—")})، البريد الإلكتروني: ${L(o.supervisor.email)}، (والذي يشار له لاحقًا بالمشرف)</li>
</ol>
<h2>مقدمة:</h2>
<p>${intro}، ورغبة الطرف الأول في تنسيق وتسهيل ربط الطرف الثاني بأحد مقدمي الخدمة المؤهلين (المشرف)، فقد تم الاتفاق بين الطرفين على ما يلي</p>
<h2>البند الأول: موضوع الاتفاقية</h2>
<p>يقوم الطرف الأول بربط المتدرب بأحد مقدمي خدمات الإشراف المؤهلين (المشرف)، وفقًا للمعايير المهنية المعتمدة، ويقتصر دور الطرف الأول على التنسيق دون تحمل أي مسؤولية فنية أو مهنية ناتجة عن الخدمات المقدمة.</p>
<p>خلال فترة العمل الميداني، يشارك المتدرب في أنشطة تشمل تقديم خدمات تحليل السلوك المباشر، الالتزام بخطة العلاج المصممة لكل حالة حضور جلسات الإشراف المنتظمة الفردية والجماعية، وإرسال تقارير التقدم الأسبوعية. كما يلتزم المتدرب بجمع البيانات، توثيق الملاحظات بعد كل جلسة، والتعاون مع المشرف في تطبيق مبادئ وأساليب علاج ABA، بما في ذلك الإبلاغ عن أي خلل في تنفيذ البرامج.</p>
<h2>البند الثاني: مدة الاتفاقية</h2>
<p>تسري هذه الاتفاقية لمدة (${months} شهرًا) تبدأ من تاريخ توقيعها.</p>
<h2>البند الثالث: المقابل المالي</h2>
<ol>
<li>يلتزم المتدرب بسداد الرسوم الشهرية لمدة (${months} شهرًا) لاستمرار الخدمة، وذلك بناء على اختيار المتدرب للمشرف حسب عرض السعر رقم (${L(o.quoteNo)}) الموقع في تاريخ ${L(slashDate(issued))}</li>
<li>يحق للمتدرب استرجاع المبلغ المدفوع في حال عدم بدء جلسات الإشراف خلال أسبوعين من تاريخ توقيع العقد.</li>
<li>بمجرد بدء أول جلسة إشراف، يُعتبر المبلغ المدفوع نهائيًا وغير قابل للاسترداد.</li>
<li>يلتزم المتدرب بحضور ما لا يقل عن أربع (4) ساعات إشرافية مع المشرف قبل تقديم طلب تغيير المشرف.</li>
<li>في حال الانسحاب، يلتزم المتدرب بسداد قيمة الساعات الإشرافية التي تم الحصول عليها ولم يتم دفعها.</li>
<li>يكون الحد الأدنى للساعات الإشرافية خلال الشهر ساعة واحدة، والحد الأعلى سبع (7) ساعات، ويلتزم المتدرب بدفع القسط الشهري كاملًا بغض النظر عن عدد الساعات المنفذة.</li>
<li>في حال أكمل المتدرب ساعات الإشراف الأساسية قبل انتهاء فترة التقسيط، فيتم استلام شهادة الإشراف بعد سداد كامل الرسوم المتبقية.</li>
<li>يجب إنهاء ساعات الإشراف خلال مدة أقصاها ${months} شهرًا، وفق ما يتم الاتفاق عليه بين الطرفين.</li>
<li>في حال تأخر المتدرب عن سداد القسط الشهري لأكثر من 15 يومًا، يحق للطرف الأول تعليق الخدمة مؤقتًا حتى يتم السداد.</li>
<li>إذا تجاوز التأخير مدة 30 يومًا، يحق للطرف الأول إنهاء العقد، ويتم حينها احتساب الساعات المنفذة ومطالبة المتدرب بالمبلغ المتبقي.</li>
<li>في حال تغيب المتدرب عن الجلسة دون إشعار مسبق، يتم احتساب قيمة الساعة كاملة.</li>
</ol>
<h2>البند الرابع: الالتزامات</h2>
<h3>التزامات المشرف:</h3>
<ol>
<li>يلتزم المشرف بتلبية متطلبات تأهيل الإشراف المعتمدة من QABA، والامتثال لأي تحديثات أو تغييرات تطرأ عليها، والمحافظة على استمراريتها طوال مدة الإشراف.</li>
<li>يلتزم المشرف ببدء جلسات الإشراف مع المتدرب بعد توقيع عقده مع المتدرب مباشرة.</li>
<li>يلتزم المشرف بتوجيه المتدرب بخصوص طبيعة الساعات الإشرافية (مباشرة وغير مباشرة)، وآلية احتسابها، ومساعدته في استكمال نموذج تتبع الساعات.</li>
<li>يلتزم المشرف بإعداد خطة إشراف للمتدرب استنادًا إلى نتائج تقييم الكفاءة الأولي في بداية فترة الإشراف.</li>
<li>يلتزم المشرف بإعادة تقييم كفاءة المتدرب بعد 90 يومًا وتقديم تغذية راجعة مستمرة وفقًا لمدونة الأخلاقيات لضمان فعالية الإشراف.</li>
<li>يلتزم المشرف بتقديم تقارير واضحة عن تقدم المتدرب نحو تحقيق أهدافه التدريبية، بما في ذلك تحديد مجالات التقدم أو الحاجة للتحسين.</li>
<li>يلتزم المشرف بتقديم ما لا يقل عن 5٪ من الإشراف المباشر شهريًا نسبةً إلى ساعات عمل المتدرب، وفق متطلبات البورد.</li>
<li>يلتزم المشرف بإقامة جلسات إشراف الجماعية دورية بنسبة لا تتجاوز 50٪ من ساعات المتدرب.</li>
<li>يلتزم المشرف بعدم تجاوز الحد الأقصى للساعات الإشرافية الشهرية، ويتحمل المسؤولية الكاملة عند تجاوز الحد المسموح، خاصة في حال عمل المتدرب لأكثر من 140 ساعة شهريًا.</li>
<li>يلتزم المشرف بإشعار مسبق لا يقل عن 6 ساعات، عبر الوسائل المعتمدة (البريد الإلكتروني أو جوجل كاليندر)، عند الاعتذار عن أي جلسة إشراف مجدولة.</li>
<li>يلتزم المشرف بالاحتفاظ بمقعد المتدرب خلال فترة التأجيل المسموحة.</li>
<li>يلتزم المشرف بعدم إصدار شهادة الإشراف إلا بعد توقيع المتدرب على المخالصة المالية، وموافقة إدارة منصة سلوكيرا.</li>
<li>يلتزم المشرف بسياسات المنصة ويوافق على أي بنود منصوص عليها ضمن تلك السياسات.</li>
</ol>
<h3>التزامات المتدرب:</h3>
<ol>
<li>يلتزم المتدرب بالامتثال لكافة متطلبات وإجراءات مجلس QABA، بما في ذلك السرية والتوثيق، الأنشطة، وساعات الإشراف، والعمل بأي تحديثات تطرأ، مع ضمان الاستمرارية طوال فترة الإشراف.</li>
<li>يلتزم المتدرب بتوقيع نماذج موافقة التصوير من جهة العمل وأسر الحالات.</li>
<li>يلتزم المتدرب ببدء جلسات الإشراف مع المشرف بعد توقيع عقده مباشرة.</li>
<li>يلتزم المتدرب بأن لا تتجاوز الساعات الإشرافية المباشرة 40٪، وألا تقل الساعات غير المباشرة (العمل مع العميل) عن 60٪ من إجمالي ساعات العمل الشهرية.</li>
<li>يلتزم المتدرب بتعبئة أوراق العمل والنماذج الخاصة بالإشراف، وتحديث ملف Excel بساعات العمل والإشراف بشكل دوري، ومراجعتها شهريًا مع المشرف، ولا يتحمل الطرف الأول مسؤولية أي أخطاء أو تأخير في التسجيل.</li>
<li>يلتزم المتدرب بتعبئة نموذج تقييم الكفاءة الأولي مع المشرف في بداية الإشراف، وإعادة التقييم كل 90 يومًا، إضافة إلى إكمال أي مهام إشرافية يطلبها المشرف.</li>
<li>يلتزم المتدرب بإكمال عدد ساعات العمل الشهرية التي لا تقل عن 20 ساعة، ولا تزيد عن 140 ساعة، حسب تعليمات البورد، ويحصل مقابل ساعات العمل إشراف 5٪ مع المشرف شهريًا.</li>
<li>يلتزم المتدرب بحضور جلسات الإشراف الجماعية دوريًا بنسبة لا تتجاوز 50٪ من ساعاته الإشرافية.</li>
<li>يلتزم المتدرب بإشعار مسبق لا يقل عن 6 ساعات، عبر الوسائل المعتمدة (البريد الإلكتروني أو جوجل كاليندر)، عند الاعتذار أو طلب تعديل موعد أي جلسة إشراف مجدولة.</li>
<li>عند تكرار التغيب غير المبرر عن الجلسات 3 مرات، يُمنح المتدرب إنذارات تدريجية، ويُحتسب التغيب الثاني كجلسة مدفوعة. في حال التغيب الثالث، يتم إيقاف الإشراف دون تعويض مالي ويُدرج المتدرب في قائمة الانتظار.</li>
<li>يُسمح للمتدرب بتأجيل الإشراف لمدة 30 يومًا على أن يتم التبليغ قبل تاريخ بدء التأجيل بمدة لا تقل عن 14 يوم، ويرفع الطلب رسميًا للمشرف على البريد الإلكتروني مع وجود نسخة للبريد الإلكتروني ${L("Care@sulukera.com")} .</li>
<li>في حال تجاوز التأجيل 30 يومًا، يُنقل المتدرب مباشرة إلى قائمة الانتظار ولا يضمن الطرف الأول استمراره مع نفس المشرف.</li>
<li>يلتزم المتدرب بالاحتفاظ بنسخة من جميع مستندات الإشراف لمدة لا تقل عن سبع سنوات من تاريخ آخر جلسة.</li>
<li>يلتزم المتدرب بسياسات المنصة ويوافق على أي بنود منصوص عليها ضمن تلك السياسات.</li>
</ol>
<h2>البند الخامس: إنهاء الاتفاقية</h2>
<p>تنتهي العلاقة الإشرافية في الحالات التالية:</p>
<ol>
<li>إذا قرر المشرف أو المتدرب إنهاء العلاقة الإشرافية.</li>
<li>عندما لا يوجد أي تقدم أو استجابة للتغذية الراجعة من المشرف أو المتدرب بعد 3 محاولات من التنبيه.</li>
<li>حدوث انتهاكات فادحة لقواعد الأخلاق.</li>
<li>إذا أخل المشرف أو المتدرب بأحد سياسات منصة سلوكيرا.</li>
</ol>
<h2>البند السادس: مدة الاتفاقية</h2>
<p>تصبح هذه الاتفاقية سارية اعتبارًا من تاريخ العقد وتظل سارية حتى انتهاء ساعات الإشراف المتفق عليها بين الطرفين أو عندما ينهي أي من الطرفين هذه الاتفاقية من خلال تقديم إشعار كتابي مسبق قبل 30 يومًا إلى الطرف الآخر بفسخ الاتفاقية.</p>
<p class="c"><b>والله ولي التوفيق،،</b></p>
${signaturesBlock(o, a)}
${opts.screen ? "" : signingLog(o)}
${opts.screen ? "</div>" : ""}</body></html>`;
}

export function agreementHeaderFooter(a: Assets) {
  return {
    header: `<div style="width:100%;padding:0 18mm;display:flex;justify-content:space-between;align-items:center;font-size:8px;color:#62667e;font-family:sans-serif"><img src="${a.logo}" style="height:34px"><span>CR 1010636715 · VAT 312431406100003</span></div>`,
    footer: `<div style="width:100%;font-size:8px;font-family:sans-serif;color:#fff;background:#1f3fe0;-webkit-print-color-adjust:exact;padding:6px 18mm;display:flex;justify-content:space-between;margin-bottom:-10px"><span>+966 50 084 0424 · info@sulukera.com · sulukera.com</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
  };
}
