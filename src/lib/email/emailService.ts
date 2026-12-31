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
/**
 * «Passed the competency assessment»: the approved design (program owner 2026-12-31). Tables and inline
 * styles, as email needs. Plex loads where the mail app allows web fonts; Gmail shows Tahoma or Arial.
 */
export function renderCompetencyCompletionEmail(data: CompletionEmail) {
  const ink = "#24324A", mute = "#5B6880", line = "#E4EAF3", store = "https://store.sulukera.com/ar/";
  const font = "font-family:'IBM Plex Sans Arabic',Tahoma,Arial,sans-serif";
  const table = 'role="presentation" cellpadding="0" cellspacing="0"';
  const a = (url: string, text: string) => `<a href="${url}" style="color:${PRIMARY};font-weight:600;text-decoration:underline">${text}</a>`;
  const h = (text: string) => `<h2 style="${font};margin:0 0 14px;font-size:19px;line-height:1.5;font-weight:700;color:${DEEP}">${text}</h2>`;
  const p = (text: string, margin = "0 0 28px") => `<p style="${font};margin:${margin};font-size:16px;line-height:1.9;color:${ink}">${text}</p>`;
  const tag = `&nbsp;&nbsp;<span style="display:inline-block;background:#E8F0FF;color:${PRIMARY};font-size:13px;font-weight:600;line-height:1;padding:6px 10px;border-radius:6px;white-space:nowrap">مرفق مع البريد</span>`;
  const step = (n: number, title: string, note = "", extra = "") => `<tr>
<td width="34" valign="top" style="${font};padding:18px 0;border-top:1px solid ${line};font-size:20px;font-weight:700;line-height:1.5;color:${PRIMARY}">${n}</td>
<td valign="top" style="${font};padding:18px 0;border-top:1px solid ${line};font-size:16px;line-height:1.8;color:${ink}"><b style="color:${DEEP}">${title}</b>${extra}${note ? `<div style="color:${mute};font-size:15px;margin-top:4px">${note}</div>` : ""}</td></tr>`;
  const row = (label: string, value: string) => `<tr><td style="${font};padding:4px 0 4px 20px;font-size:15px;color:${mute};white-space:nowrap">${label}</td><td dir="ltr" align="right" style="${font};padding:4px 0;font-size:16px;font-weight:600;color:${DEEP}">${escapeHtml(value)}</td></tr>`;
  const link = (path: string, text: string) => `<tr><td style="${font};padding:13px 0;border-top:1px solid ${line};font-size:16px;line-height:1.6">${a(`${store}${path}`, text)}</td></tr>`;
  return `<!DOCTYPE html>
<html dir="rtl" lang="ar"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width">
<style>@import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;600;700&display=swap');</style>
<style>@media(max-width:480px){.pad{padding-left:22px!important;padding-right:22px!important}.big{font-size:26px!important}}</style></head>
<body style="margin:0;padding:0;background:#EEF2F8"><table ${table} width="100%" dir="rtl" style="background:#EEF2F8"><tr><td align="center" style="padding:28px 12px">
<table ${table} width="600" dir="rtl" style="width:100%;max-width:600px;background:#fff;border-radius:14px;overflow:hidden;text-align:right">
<tr><td class="pad" style="background:${DEEP};padding:30px 40px 34px"><img src="${APP_URL}/email-logo.png" width="112" alt="سلوكيرا" style="display:block;border:0;height:auto;margin:0 0 26px;color:#fff">
<div class="big" style="${font};font-size:31px;line-height:1.4;font-weight:700;color:#fff">مبارك اجتيازك تقييم الكفاءة</div>
<div style="${font};font-size:17px;line-height:1.7;color:#BFD0F5;margin-top:6px">${escapeHtml(data.name)}</div></td></tr>
<tr><td class="pad" style="padding:32px 40px 8px">
${p("أسعد الله أوقاتك بكل خير، وفالك الرخصة بإذن الله. بقي لك التقديم على اختبار رخصة ABAT، وهذه خطواته.")}
${h("ارفع هذه الملفات على موقع QABA")}
<table ${table} width="100%" style="margin:0 0 30px">
${step(1, "نموذج الساعات", "موقّع من المشرف وجاهز للرفع كما هو.", tag)}
${step(2, "شهادة خلو السوابق", `استخرجها من منصة أبشر، وهذا ${a("https://www.youtube.com/watch?v=SQjjgszLsaQ", "شرح الطريقة بالفيديو")}. وإن كنت على رأس العمل يكفي نموذج الخلفية الجنائية المرفق، يعبّيه مديرك ويوقّعه.`)}
${step(3, "شهادة الـ 40 ساعة التدريبية")}
${step(4, "صورة الهوية الوطنية")}
</table>
${h("أدخل بيانات المشرف")}
${p("في خانة بيانات المشرف وفي خانة التوصية Recommendation:", "0 0 12px")}
<table ${table} width="100%" style="margin:0 0 32px;background:#F4F7FD;border-radius:10px"><tr><td style="padding:16px 20px"><table ${table}>${row("الاسم", data.supervisor.name)}${row("البريد", data.supervisor.email)}</table></td></tr></table>
${h("المرفقات")}
${p("نموذج الساعات، ونموذج الخلفية الجنائية، ودليل مصوّر للتسجيل في موقع QABA خطوة بخطوة.")}
${h("للاستعداد للاختبار")}
<table ${table} width="100%" style="margin:0 0 28px">
${link("aba-test/p1695048528?from=search-bar", "اختبار تجريبي في تحليل السلوك التطبيقي")}
${link("%D8%A7%D8%AE%D8%AA%D8%A8%D8%A7%D8%B1-%D8%AA%D8%AC%D8%B1%D9%8A%D8%A8%D9%8A-%D9%84%D9%80-abat-%D8%A8%D8%A7%D9%84%D9%84%D8%BA%D8%A9-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9/p1114152904?from=search-bar", "الاختبار التجريبي باللغة العربية")}
${link("%D8%A7%D8%AE%D8%AA%D8%A8%D8%A7%D8%B1-%D8%AA%D8%AC%D8%B1%D9%8A%D8%A8%D9%8A-%D9%84%D9%80-abat-%D8%A8%D8%A7%D9%84%D9%84%D8%BA%D8%A9-%D8%A7%D9%84%D8%A7%D9%86%D8%AC%D9%84%D9%8A%D8%B2%D9%8A%D8%A9-abat-mock-exam/p1037435453?from=search-bar", "الاختبار التجريبي باللغة الإنجليزية")}
${link("abatexam-preparationnote/p2136943185?from=search-bar", "مذكرة الاستعداد لاختبار البورد")}
</table></td></tr>
<tr><td class="pad" style="${font};background:#F4F7FD;padding:22px 40px;font-size:15px;line-height:1.8;color:${mute}">عندك سؤال؟ رد على هذا البريد ونساعدك.<br><b style="color:${DEEP}">فريق سلوكيرا</b></td></tr>
</table></td></tr></table></body></html>`;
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
