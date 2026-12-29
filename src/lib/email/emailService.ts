// src/lib/email/emailService.ts

interface BookingEmailData {
  studentName: string;
  studentEmail: string;
  supervisorName: string;
  supervisorEmail?: string;
  date: string;
  time: string;
  meetLink: string;
  managementToken: string;
  referenceNumber?: string;
  locale?: "ar" | "en";
}

const APP_URL =
  process.env.NEXT_PUBLIC_APP_URL || "https://super-gray-zeta.vercel.app";
const PRIMARY = "#0D40FC";
const DEEP = "#001442";

type EmailAttachment = { filename: string; content: string /* base64 */ };

async function sendEmail(
  to: string | string[],
  subject: string,
  html: string,
  attachments?: EmailAttachment[],
  extra: { cc?: string; replyTo?: string } = {},
): Promise<void> {
  const apiKey = process.env.EMAIL_SERVICE_API_KEY;
  if (!apiKey) {
    console.log("[EMAIL MOCK]", { to, subject });
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: `${process.env.EMAIL_FROM_NAME || "واجهة الإشراف الموحدة | سلوكيرا"} <${process.env.EMAIL_FROM_ADDRESS || "noreply@sulukera.com"}>`,
      to,
      subject,
      html,
      ...(attachments?.length ? { attachments } : {}),
      ...(extra.cc ? { cc: extra.cc } : {}),
      ...(extra.replyTo ? { reply_to: extra.replyTo } : {}),
    }),
  });
  if (!res.ok) {
    const error = await res.json();
    console.error("Resend API error:", JSON.stringify(error));
    throw new Error(`Email failed: ${JSON.stringify(error)}`);
  }
  const result = await res.json();
  console.log("[EMAIL SENT]", { to, subject, id: result.id });
}

export async function sendTraineeInvitationEmail(data: {
  name: string;
  email: string;
  resetLink: string;
  supervisorName: string;
}): Promise<void> {
  const html = baseTemplate(`
    <h2>مرحبًا ${data.name}</h2>
    <p>تم إنشاء حسابك في واجهة الإشراف الموحدة | سلوكيرا وإسنادك إلى المشرف <strong>${data.supervisorName}</strong>.</p>
    <p>اضغط الزر التالي لإنشاء كلمة المرور والدخول إلى لوحة تسجيل الساعات:</p>
    <div style="text-align:center;margin:24px 0"><a href="${data.resetLink}" class="btn">إنشاء كلمة المرور</a></div>
    <p style="font-size:12px;color:#94A3B8">هذا الرابط مخصص لك، فلا تشاركه مع أي شخص.</p>
  `);
  await sendEmail(data.email, "إنشاء حساب المتدرب في واجهة الإشراف الموحدة | سلوكيرا", html);
}

export async function sendSupervisorInvitationEmail(data: {
  name: string;
  email: string;
  activationLink: string;
  guideLink: string;
  traineeCount: number;
}): Promise<void> {
  const trainees = data.traineeCount > 0
    ? `، ونُقلت إليه ملفات متدربيكم البالغ عددهم ${data.traineeCount} مع ساعات الإشراف المسجلة لديكم.`
    : ".";
  const html = baseTemplate(`
    <p>السلام عليكم ورحمة الله وبركاته،</p>
    <h2>${escapeHtml(data.name)}</h2>
    <p>يسعدنا إبلاغكم بانتقال متابعة الإشراف الميداني في سلوكيرا إلى واجهة الإشراف الموحدة، وقد جرى تجهيز حسابكم فيها${trainees}</p>
    <p>لتفعيل الحساب، نرجو الضغط على الزر أدناه وإنشاء كلمة المرور.</p>
    <div style="text-align:center;margin:24px 0"><a href="${data.activationLink}" class="btn">تفعيل الحساب</a></div>
    <table class="details">
      <tr><td>بريد الدخول</td><td dir="ltr" style="text-align:right">${escapeHtml(data.email)}</td></tr>
      <tr><td>صلاحية رابط التفعيل</td><td>14 يومًا</td></tr>
    </table>
    <p>ونرجو الاطلاع على دليل المشرف قبل البدء، إذ يوضح خطوات الدخول، وإكمال تواريخ الجلسات المنقولة من ملفكم، وتسجيل جلسات الإشراف، ومراجعة الساعات والاعتماد الشهري.</p>
    <div style="text-align:center;margin:16px 0"><a href="${data.guideLink}" class="btn-outline">دليل المشرف</a></div>
    <p>شاكرين لكم تعاونكم، ونسعد بتلقي ملاحظاتكم عبر المحادثات داخل الواجهة.</p>
    <p>مع خالص التقدير،<br/>إدارة الإشراف الميداني | سلوكيرا</p>
    <p style="font-size:12px;color:#94A3B8">في حال انتهاء صلاحية الرابط، يمكن إنشاء كلمة مرور جديدة من خيار نسيت كلمة المرور في صفحة الدخول. هذا الرابط مخصص لكم، فنرجو عدم مشاركته.</p>
  `);
  await sendEmail(data.email, "تفعيل حسابكم في واجهة الإشراف الموحدة | سلوكيرا", html);
}

export async function sendTraineeActivationEmail(data: {
  name: string;
  email: string;
  activationLink: string;
  guideLink: string;
  supervisorName: string;
}): Promise<void> {
  const supervisor = data.supervisorName ? `، ونُقلت إليه ساعات الإشراف المسجلة لدى المشرف ${escapeHtml(data.supervisorName)}` : "";
  const html = baseTemplate(`
    <p>السلام عليكم ورحمة الله وبركاته،</p>
    <h2>${escapeHtml(data.name)}</h2>
    <p>يسعدنا إبلاغكم بانتقال متابعة ساعات الإشراف الميداني في سلوكيرا إلى واجهة الإشراف الموحدة، وقد جرى تجهيز حسابكم فيها${supervisor}.</p>
    <p>لتفعيل الحساب، يرجى الضغط على الزر أدناه وإنشاء كلمة المرور.</p>
    <div style="text-align:center;margin:24px 0"><a href="${data.activationLink}" class="btn">تفعيل الحساب</a></div>
    <table class="details">
      <tr><td>بريد الدخول</td><td dir="ltr" style="text-align:right">${escapeHtml(data.email)}</td></tr>
      <tr><td>صلاحية رابط التفعيل</td><td>14 يومًا</td></tr>
    </table>
    <p>ونرجو الاطلاع على دليل المتدرب قبل البدء، إذ يوضح خطوات الدخول، ومراجعة الساعات المنقولة، وتسجيل ساعات الميدان، والإقرار بجلسات الإشراف والسجل الشهري.</p>
    <div style="text-align:center;margin:16px 0"><a href="${data.guideLink}" class="btn-outline">دليل المتدرب</a></div>
    <p>مع خالص التقدير،<br/>إدارة الإشراف الميداني | سلوكيرا</p>
    <p style="font-size:12px;color:#94A3B8">في حال انتهاء صلاحية الرابط، يمكن إنشاء كلمة مرور جديدة من خيار نسيت كلمة المرور في صفحة الدخول. هذا الرابط مخصص لكم، فنرجو عدم مشاركته.</p>
  `);
  await sendEmail(data.email, "تفعيل حسابكم في واجهة الإشراف الموحدة | سلوكيرا", html);
}

// ─── Template base ───────────────────────────────────────────────
function baseTemplate(content: string, dir: "rtl" | "ltr" = "rtl") {
  return `<!DOCTYPE html>
<html dir="${dir}" lang="${dir === "rtl" ? "ar" : "en"}">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width"><style>
  body{margin:0;padding:0;background:#F8FAFC;font-family:Arial,Helvetica,sans-serif;}
  .wrap{max-width:600px;margin:32px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.08);}
  .header{background:linear-gradient(135deg,${PRIMARY},${DEEP});padding:28px 36px;text-align:center;}
  .logo{font-size:28px;font-weight:900;color:#ffffff;letter-spacing:-1px;}
  .logo-en{font-size:12px;color:#55D7FF;letter-spacing:0.15em;opacity:.8;margin-top:2px;}
  .body{padding:32px 36px;}
  .footer{background:#F8FAFC;padding:20px 36px;text-align:center;border-top:1px solid #EEF2F7;}
  .footer p{color:#94A3B8;font-size:12px;margin:0;}
  .ref-box{background:linear-gradient(135deg,rgba(13,64,252,0.05),rgba(85,215,255,0.05));border:1.5px dashed rgba(13,64,252,0.2);border-radius:12px;padding:16px;text-align:center;margin:20px 0;}
  .ref-label{font-size:12px;color:#8898AA;margin-bottom:4px;}
  .ref-num{font-size:22px;font-weight:900;color:${PRIMARY};letter-spacing:0.08em;font-family:monospace;}
  table.details{width:100%;border-collapse:collapse;margin:20px 0;border-radius:10px;overflow:hidden;}
  table.details td{padding:12px 16px;font-size:14px;}
  table.details tr:nth-child(odd) td{background:#F8FAFC;}
  table.details td:first-child{font-weight:700;color:#001442;width:40%;}
  table.details td:last-child{color:#4A5568;}
  .btn{display:inline-block;background:${PRIMARY};color:white;padding:14px 28px;border-radius:12px;text-decoration:none;font-weight:700;font-size:14px;margin:8px 4px;}
  .btn-outline{display:inline-block;background:transparent;color:${PRIMARY};padding:12px 24px;border-radius:12px;text-decoration:none;font-weight:600;font-size:13px;border:1.5px solid rgba(13,64,252,0.3);margin:8px 4px;}
  .alert-box{background:rgba(245,158,11,0.07);border:1.5px solid rgba(245,158,11,0.25);border-radius:10px;padding:14px 18px;margin:16px 0;}
  .alert-title{font-size:13px;font-weight:700;color:#d97706;margin-bottom:8px;}
  .alert-item{font-size:12px;color:#4A5568;margin-bottom:5px;display:flex;align-items:flex-start;gap:6px;}
  h2{color:${DEEP};font-size:20px;margin:0 0 8px;}
  p{color:#4A5568;font-size:14px;line-height:1.7;margin:8px 0;}
</style></head>
<body><div class="wrap">
  <div class="header">
    <img src="${APP_URL}/email-logo.png" width="150" height="62" alt="سلوكيرا" style="display:block;margin:0 auto;border:0;height:auto;max-width:150px" />
    <div class="logo-en">واجهة الإشراف الموحدة</div>
  </div>
  <div class="body">${content}</div>
  <div class="footer"><p>واجهة الإشراف الموحدة | سلوكيرا © ${new Date().getFullYear()}</p></div>
</div></body></html>`;
}

// ─── 1. تأكيد الحجز — للطالب ─────────────────────────────────────
export async function sendBookingConfirmationEmail(
  data: BookingEmailData,
): Promise<void> {
  const manageUrl = `${APP_URL}/ar/login`;

  const html = baseTemplate(`
    <h2>مرحباً ${data.studentName}، 🎉</h2>
    <p>تم تأكيد حجز جلستك بنجاح. إليك كل التفاصيل:</p>

    ${
      data.referenceNumber
        ? `
    <div class="ref-box">
      <div class="ref-label">رقم الحجز المرجعي — احتفظ به</div>
      <div class="ref-num">${data.referenceNumber}</div>
      <div style="font-size:11px;color:#94A3B8;margin-top:6px;">يمكنك تتبع حجزك عبر هذا الرقم</div>
    </div>`
        : ""
    }

    <table class="details">
      <tr><td>👨‍🏫 المشرف</td><td>${data.supervisorName}</td></tr>
      <tr><td>📅 التاريخ</td><td>${data.date}</td></tr>
      <tr><td>🕐 الوقت</td><td>${data.time}</td></tr>
      <tr><td>⏱️ المدة</td><td>30 دقيقة</td></tr>
    </table>

    <div style="text-align:center;margin:24px 0;">
      ${data.meetLink ? `<a href="${data.meetLink}" class="btn">🎥 انضم عبر Google Meet</a>` : ""}
      <a href="${manageUrl}" class="btn-outline">الدخول إلى حسابي</a>
    </div>

    <div class="alert-box">
      <div class="alert-title">📌 تعليمات قبل الجلسة</div>
      <div class="alert-item">• تأكد من استقرار اتصال الإنترنت قبل 5 دقائق</div>
      <div class="alert-item">• احضر ورقة وقلم لتدوين الملاحظات</div>
      <div class="alert-item">• كن في مكان هادئ خالٍ من الإزعاج</div>
      <div class="alert-item">• افتح رابط Google Meet قبل دقيقتين من الموعد</div>
    </div>

    <p style="font-size:12px;color:#94A3B8;margin-top:20px;">
      يمكنك متابعة جميع مواعيدك من <a href="${manageUrl}" style="color:${PRIMARY};">حسابك في واجهة الإشراف الموحدة</a>.
    </p>
  `);

  await sendEmail(
    data.studentEmail,
    `✅ تم تأكيد حجزك — ${data.date} الساعة ${data.time}`,
    html,
  );
}

// ─── 2. إشعار للمشرف عند حجز جديد ───────────────────────────────
export async function sendSupervisorBookingNotification(
  data: BookingEmailData,
): Promise<void> {
  if (!data.supervisorEmail) return;

  const html = baseTemplate(`
    <h2>حجز جديد 📬</h2>
    <p>لديك جلسة جديدة محجوزة معك على المنصة.</p>

    <table class="details">
      <tr><td>👤 الطالب</td><td>${data.studentName}</td></tr>
      <tr><td>📅 التاريخ</td><td>${data.date}</td></tr>
      <tr><td>🕐 الوقت</td><td>${data.time}</td></tr>
      <tr><td>⏱️ المدة</td><td>30 دقيقة</td></tr>
      ${data.referenceNumber ? `<tr><td>🔢 الرقم المرجعي</td><td style="font-family:monospace;font-weight:700;">${data.referenceNumber}</td></tr>` : ""}
    </table>

    ${
      data.meetLink
        ? `
    <div style="text-align:center;margin:24px 0;">
      <a href="${data.meetLink}" class="btn">🎥 رابط Google Meet</a>
    </div>`
        : ""
    }

    <p style="font-size:12px;color:#94A3B8;">
      يمكنك إدارة مواعيدك من <a href="${APP_URL}/ar/supervisor-dashboard" style="color:${PRIMARY};">لوحة المشرف</a>
    </p>
  `);

  await sendEmail(
    data.supervisorEmail,
    `📬 حجز جديد — ${data.studentName} | ${data.date} الساعة ${data.time}`,
    html,
  );
}

// ─── 3. تذكير قبل 24 ساعة — للطالب ──────────────────────────────
export async function sendReminderEmail(data: BookingEmailData): Promise<void> {
  const html = baseTemplate(`
    <h2>تذكير بجلستك غداً ⏰</h2>
    <p>هذا تذكير بجلسة الإشراف المقررة غداً مع ${data.supervisorName}.</p>

    <table class="details">
      <tr><td>👨‍🏫 المشرف</td><td>${data.supervisorName}</td></tr>
      <tr><td>📅 التاريخ</td><td>${data.date}</td></tr>
      <tr><td>🕐 الوقت</td><td>${data.time}</td></tr>
    </table>

    ${
      data.meetLink
        ? `
    <div style="text-align:center;margin:24px 0;">
      <a href="${data.meetLink}" class="btn">🎥 انضم عبر Google Meet</a>
    </div>`
        : ""
    }

    <div class="alert-box">
      <div class="alert-title">📌 تذكير</div>
      <div class="alert-item">• افتح الرابط قبل دقيقتين من الموعد</div>
      <div class="alert-item">• تأكد من اتصال الإنترنت</div>
    </div>
  `);

  await sendEmail(
    data.studentEmail,
    `⏰ تذكير: جلستك غداً مع ${data.supervisorName} الساعة ${data.time}`,
    html,
  );
}

// ─── 4. إيميل الإلغاء — للطالب ───────────────────────────────────
export async function sendCancellationEmail(
  studentEmail: string,
  studentName: string,
  date: string,
  time: string,
): Promise<void> {
  const html = baseTemplate(`
    <h2>تم إلغاء حجزك</h2>
    <p>مرحباً ${studentName}،</p>
    <p>تم إلغاء حجزك ليوم <strong>${date}</strong> الساعة <strong>${time}</strong> بنجاح.</p>
    <div style="text-align:center;margin:24px 0;">
      <a href="${APP_URL}/ar" class="btn">📅 احجز موعداً جديداً</a>
    </div>
    <p style="font-size:12px;color:#94A3B8;">إذا لم تطلب هذا الإلغاء، يرجى التواصل معنا فوراً.</p>
  `);

  await sendEmail(studentEmail, `❌ تم إلغاء حجزك — ${date}`, html);
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

/** A new in-platform message. Sent once per unread streak, not per message. */
export async function sendNewMessageEmail(data: { to: string; fromName: string; preview: string; path: string }): Promise<void> {
  const preview = data.preview.length > 280 ? `${data.preview.slice(0, 280)}…` : data.preview;
  const html = baseTemplate(`
    <h2>رسالة جديدة من ${escapeHtml(data.fromName)}</h2>
    <p style="white-space:pre-line;background:#F1F5F9;border-radius:12px;padding:14px 16px;color:#0F172A;">${escapeHtml(preview)}</p>
    <div style="text-align:center;margin:24px 0;">
      <a href="${APP_URL}${data.path}" class="btn">فتح المحادثة</a>
    </div>
    <p style="font-size:12px;color:#94A3B8;">لن نرسل لك بريدًا آخر عن هذه المحادثة حتى تقرأها.</p>
  `);
  await sendEmail(data.to, `رسالة جديدة من ${data.fromName}`, html);
}

/** A trainee has not logged hours for a while, or the month is ending short. */
export async function sendLoggingReminderEmail(data: {
  to: string; name: string; kind: "week" | "fortnight" | "monthEnd" | "supervisor"; days?: number; monthHours?: number; traineeName?: string;
}): Promise<void> {
  const name = escapeHtml(data.name);
  const content = data.kind === "supervisor"
    ? { subject: `متدرب لم يسجّل ساعاته منذ ${data.days} يومًا`, body: `<h2>مرحبًا ${name}</h2><p>المتدرب <strong>${escapeHtml(data.traineeName || "")}</strong> لم يسجّل أي ساعات منذ ${data.days} يومًا. نقترح التواصل معه للاطمئنان ومساعدته على الاستمرار.</p>`, path: "/ar/supervisor-dashboard?section=trainees" }
    : data.kind === "monthEnd"
      ? { subject: "الشهر يقترب من نهايته", body: `<h2>مرحبًا ${name}</h2><p>سجّلت هذا الشهر <strong>${data.monthHours ?? 0} ساعة</strong>، والحد الأدنى الشهري 20 ساعة. سجّل ساعاتك قبل نهاية الشهر حتى تُحتسب.</p>`, path: "/ar/trainee-dashboard" }
      : { subject: data.kind === "week" ? "لم تسجّل ساعاتك منذ أسبوع" : "لم تسجّل ساعاتك منذ أسبوعين", body: `<h2>مرحبًا ${name}</h2><p>لم تسجّل أي ساعات منذ ${data.days} يومًا. سجّل ساعاتك أولًا بأول حتى يراجعها مشرفك وتُحتسب في رحلتك.</p>${data.kind === "fortnight" ? "<p>أبلغنا مشرفك أيضًا ليتواصل معك إن احتجت مساعدة.</p>" : ""}`, path: "/ar/trainee-dashboard" };
  const html = baseTemplate(`
    ${content.body}
    <div style="text-align:center;margin:24px 0;">
      <a href="${APP_URL}${content.path}" class="btn">${data.kind === "supervisor" ? "فتح قائمة المتدربين" : "تسجيل ساعاتي"}</a>
    </div>
  `);
  await sendEmail(data.to, content.subject, html);
}

/** Competency assessment (تقييم الكفاءة): one email shape for every step. */
type CompetencyEmail = { to: string; subject: string; greeting: string; lines: string[]; action?: { label: string; path?: string; url?: string } };

export function renderCompetencyEmail(data: CompetencyEmail) {
  const body = data.lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("");
  const href = data.action ? data.action.url || `${APP_URL}${data.action.path || ""}` : "";
  return baseTemplate(`
    <h2>${escapeHtml(data.greeting)}</h2>
    ${body}
    ${data.action ? `<div style="text-align:center;margin:24px 0;"><a href="${href}" class="btn">${escapeHtml(data.action.label)}</a></div>` : ""}
  `);
}

export async function sendCompetencyEmail(data: CompetencyEmail): Promise<void> {
  await sendEmail(data.to, data.subject, renderCompetencyEmail(data));
}

type CompletionEmail = { name: string; supervisor: { name: string; email: string } };
/** The program's own «passed the competency assessment» message (its Drive script, 2026-12), word for word. */
export function renderCompetencyCompletionEmail(data: CompletionEmail) {
  const blue = "#2E6DB4", store = "https://store.sulukera.com/ar/";
  const a = (url: string, text: string) => `<a href="${url}" style="color:${blue};text-decoration:underline">${text}</a>`;
  const li = (html: string) => `<li style="margin-bottom:10px">${html}</li>`;
  return `<div dir="rtl" style="background:#f4f7fb;padding:24px 0;font-family:Tahoma,Arial,sans-serif">
<div style="max-width:600px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e3e9f2">
<div style="background:${blue};padding:22px;text-align:center"><div style="color:#fff;font-size:22px;font-weight:bold">مبارك الاجتياز!</div></div>
<div style="padding:26px 28px;color:#1F3A5F;font-size:15px;line-height:1.9;text-align:right">
<p style="margin:0 0 6px"><b>مرحبًا ${escapeHtml(data.name)}،</b></p>
<p style="margin:0 0 16px">أسعد الله أوقاتك بكل خير</p>
<p>نبارك لك اجتياز <b>تقييم الكفاءة (Competency Assessment)</b>، وفالك الرخصة بإذن الله!</p>
<p>لاستكمال متطلبات التقديم على اختبار الرخصة، نرجو منك رفع الملفات التالية على موقع البورد (QABA):</p>
<ol style="padding-right:20px;margin:0 0 18px">
${li(`<b>شهادة خلو السوابق:</b> يمكن استخراجها من منصة أبشر (${a("https://www.youtube.com/watch?v=SQjjgszLsaQ", "شرح فيديو للطريقة")})، أو من جهة عملك إذا كنت على رأس العمل عبر <b>نموذج الخلفية الجنائية</b> المرفق، ويُرجى تعبئته وتوقيعه من مديرك.`)}
${li("<b>شهادة الـ 40 ساعة التدريبية.</b>")}
${li("<b>صورة الهوية الوطنية.</b>")}
${li("<b>نموذج الساعات (Fieldwork Verification Form)</b> موقّعاً من المشرف، وتجده مرفقاً باسمك في هذا الإيميل.")}
</ol>
<p style="margin-bottom:8px">بعد إرفاق جميع الملفات، يُرجى إدخال بيانات المشرف في البورد وفي خانة التوصية (Recommendation):</p>
<div style="background:#eef4fc;border-right:4px solid ${blue};border-radius:6px;padding:12px 16px;margin-bottom:20px">اسم المشرف: <b dir="ltr">${escapeHtml(data.supervisor.name)}</b><br>البريد الإلكتروني: <b dir="ltr">${escapeHtml(data.supervisor.email)}</b></div>
<p style="margin-bottom:6px"><b>المرفقات:</b> نموذج الساعات، نموذج الخلفية الجنائية، دليل التسجيل في موقع QABA.</p>
<hr style="border:none;border-top:1px solid #e3e9f2;margin:22px 0">
<p style="margin-bottom:8px"><b>للاستعداد لاختبار رخصة ABAT، مواد متوفرة لك في سلوكيرا:</b></p>
<ul style="padding-right:20px;margin:0 0 18px">
${li(a(`${store}aba-test/p1695048528?from=search-bar`, "اختبار تجريبي في تحليل السلوك التطبيقي"))}
${li(a(`${store}%D8%A7%D8%AE%D8%AA%D8%A8%D8%A7%D8%B1-%D8%AA%D8%AC%D8%B1%D9%8A%D8%A8%D9%8A-%D9%84%D9%80-abat-%D8%A8%D8%A7%D9%84%D9%84%D8%BA%D8%A9-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9/p1114152904?from=search-bar`, "الاختبار التجريبي باللغة العربية"))}
${li(a(`${store}%D8%A7%D8%AE%D8%AA%D8%A8%D8%A7%D8%B1-%D8%AA%D8%AC%D8%B1%D9%8A%D8%A8%D9%8A-%D9%84%D9%80-abat-%D8%A8%D8%A7%D9%84%D9%84%D8%BA%D8%A9-%D8%A7%D9%84%D8%A7%D9%86%D8%AC%D9%84%D9%8A%D8%B2%D9%8A%D8%A9-abat-mock-exam/p1037435453?from=search-bar`, "الاختبار التجريبي باللغة الإنجليزية"))}
${li(a(`${store}abatexam-preparationnote/p2136943185?from=search-bar`, "مذكرة الاستعداد لاختبار البورد – فني تحليل السلوك التطبيقي"))}
</ul>
<p>لأي استفسار، يسعدنا تواصلك معنا بالرد على هذا البريد.</p>
<p style="margin-top:18px">مع أطيب التمنيات بالتوفيق في خطواتك القادمة<br><b style="color:${blue};font-size:17px">فريق سلوكيرا</b></p>
</div></div></div>`;
}

export async function sendCompetencyCompletionEmail(data: CompletionEmail & { to: string; cc?: string; trial?: boolean; attachments: EmailAttachment[] }): Promise<void> {
  const subject = `${data.trial ? "[تجربة] " : ""}مبارك اجتيازك تقييم الكفاءة | الخطوات التالية لاختبار رخصة ABAT – ${data.name}`;
  await sendEmail(data.to, subject, renderCompetencyCompletionEmail(data), data.attachments, { cc: data.cc, replyTo: "care@sulukera.com" });
}

/** A supervision appointment was booked, scheduled or cancelled. */
export async function sendSupervisionAppointmentEmail(data: { to: string; subject: string; title: string; lines: string[]; path: string; button: string }): Promise<void> {
  const html = baseTemplate(`
    <h2>${escapeHtml(data.title)}</h2>
    ${data.lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}
    <div style="text-align:center;margin:24px 0;">
      <a href="${APP_URL}${data.path}" class="btn">${escapeHtml(data.button)}</a>
    </div>
  `);
  await sendEmail(data.to, data.subject, html);
}

/** Supervision quotes and agreements: a short message with an optional button and PDF attachments. */
export async function sendAgreementEmail(data: {
  to: string | string[];
  subject: string;
  title: string;
  paragraphs: string[];
  button?: { label: string; url: string };
  attachments?: EmailAttachment[];
}): Promise<void> {
  const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
  const html = baseTemplate(`
    <h2>${esc(data.title)}</h2>
    ${data.paragraphs.map((p) => `<p>${esc(p)}</p>`).join("")}
    ${data.button ? `<div style="text-align:center;margin:24px 0"><a href="${esc(data.button.url)}" class="btn">${esc(data.button.label)}</a></div>` : ""}
  `);
  await sendEmail(data.to, data.subject, html, data.attachments);
}
