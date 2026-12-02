import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "دليل المشرف | واجهة الإشراف الموحدة | سلوكيرا",
  description: "خطوات تفعيل الحساب واستخدام بوابة المشرف: إكمال الجلسات المستوردة، وتسجيل الإشراف، ومراجعة الساعات، والاعتماد الشهري.",
};

interface Props { params: Promise<{ locale: string }> }

const steps: { title: string; body: string[] }[] = [
  {
    title: "تفعيل الحساب",
    body: [
      "افتح رسالة «تفعيل حسابك في واجهة الإشراف الموحدة» واضغط «تفعيل الحساب».",
      "اختر كلمة مرور من 8 أحرف على الأقل، ثم ادخل من صفحة الدخول ببريدك وكلمة المرور.",
      "الرابط صالح 14 يومًا. إن انتهت صلاحيته فاكتب بريدك في صفحة الدخول واضغط «نسيت كلمة المرور؟».",
    ],
  },
  {
    title: "أكمل تواريخ الجلسات المستوردة أولًا",
    body: [
      "نقلنا ساعات الإشراف من ملفك إلى النظام. الجلسات التي لم يكن تاريخها واضحًا في الملف تظهر في قسم «اليوم» تحت «جلسات من ملفك تحتاج تاريخًا».",
      "اكتب تاريخ كل جلسة كما وقعت، فتُضاف إلى ساعات المتدرب. لا تُحتسب الجلسة قبل إكمال تاريخها.",
    ],
  },
  {
    title: "قسم «اليوم»",
    body: [
      "يجمع ما يحتاج إجراءً منك: ساعات بانتظار مراجعتك، واعتراضات المتدربين على جلسات سجّلتها، والأشهر الجاهزة للاعتماد.",
      "وينبّهك إن كان إشراف متدرب أقل من 5% من ساعاته هذا الشهر، أو لم يحصل على ساعة إشراف فردية على الأقل.",
      "اضغط أي بطاقة لتنتقل إلى المتدربين المعنيين مباشرة.",
    ],
  },
  {
    title: "تسجيل جلسة إشراف",
    body: [
      "اضغط «تسجيل جلسة إشراف»، واختر المتدرب أو المتدربين، ونوع الجلسة (فردية أو جماعية)، وتاريخها ومدتها.",
      "تصل الجلسة إلى المتدرب ليقرّ بها. إن اعترض على التاريخ أو المدة أو النوع يظهر الاعتراض لك في قسم «اليوم» لتصحيحه.",
    ],
  },
  {
    title: "ملف المتدرب",
    body: [
      "من «المتدربون» افتح ملف أي متدرب. فيه: الملخص والاعتماد الشهري، وجلسات الإشراف، ومراجعة الساعات، والمحادثة، والخطة والتقييم، والمحاضر وكل الساعات، والاتفاقية والمستندات.",
      "في «مراجعة الساعات» تعتمد ساعات الميدان التي سجّلها المتدرب أو تعيدها إليه بملاحظة.",
    ],
  },
  {
    title: "الاعتماد الشهري",
    body: [
      "يصبح الشهر جاهزًا للاعتماد حين تُراجع كل سجلاته ويقرّ المتدرب بجلسات الإشراف.",
      "اعتمد الشهر من «الملخص والاعتماد الشهري» في ملف المتدرب، أو من بطاقة «اعتماد الشهر» في قسم «اليوم».",
    ],
  },
  {
    title: "المحادثات والمقابلات",
    body: [
      "«المحادثات» للتواصل مع متدربيك ومع الإدارة داخل النظام، ويصلك بريد عند وصول رسالة جديدة.",
      "«المقابلات والمواعيد» لمواعيد المقابلات الأولية، و«السياسات» لسياسات الإشراف المعتمدة.",
    ],
  },
];

export default async function SupervisorGuidePage({ params }: Props) {
  const { locale } = await params;
  return (
    <main className="sg" dir="rtl">
      <style>{`
        .sg{--ink:#001442;--muted:#4A5568;--line:#E2E8F0;--brand:#0D40FC;--bg:#F8FAFC;--card:#fff;min-height:100vh;background:var(--bg);color:var(--ink);font-family:'IBM Plex Sans Arabic',Arial,sans-serif;padding:32px 16px 64px}
        .sg-wrap{max-width:760px;margin:0 auto}
        .sg-head{background:linear-gradient(135deg,#0D40FC,#001442);color:#fff;border-radius:20px;padding:28px 24px;margin-bottom:24px}
        .sg-head small{opacity:.8;font-size:13px}
        .sg-head h1{margin:6px 0 8px;font-size:26px}
        .sg-head p{margin:0;line-height:1.8;opacity:.92}
        .sg-step{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:20px 22px;margin-bottom:14px;display:grid;grid-template-columns:40px 1fr;gap:14px}
        .sg-num{width:36px;height:36px;border-radius:50%;background:rgba(13,64,252,.08);color:var(--brand);display:grid;place-items:center;font-weight:800}
        .sg-step h2{margin:4px 0 8px;font-size:18px}
        .sg-step ul{margin:0;padding-inline-start:18px;color:var(--muted);line-height:1.9;font-size:15px}
        .sg-foot{display:flex;flex-wrap:wrap;gap:10px;margin-top:24px}
        .sg-btn{display:inline-block;background:var(--brand);color:#fff;text-decoration:none;border-radius:12px;padding:12px 20px;font-weight:700}
        .sg-help{color:var(--muted);font-size:14px;line-height:1.8;margin-top:18px}
        @media (max-width:520px){.sg-step{grid-template-columns:1fr}.sg-head h1{font-size:22px}}
      `}</style>
      <div className="sg-wrap">
        <header className="sg-head">
          <small>واجهة الإشراف الموحدة | سلوكيرا</small>
          <h1>دليل المشرف</h1>
          <p>كل ما تحتاجه لبدء العمل في بوابة المشرف: من تفعيل الحساب إلى الاعتماد الشهري لساعات متدربيك.</p>
        </header>
        {steps.map((step, index) => (
          <section className="sg-step" key={step.title}>
            <span className="sg-num">{index + 1}</span>
            <div>
              <h2>{step.title}</h2>
              <ul>{step.body.map((line) => <li key={line}>{line}</li>)}</ul>
            </div>
          </section>
        ))}
        <div className="sg-foot">
          <Link className="sg-btn" href={`/${locale}/login`}>الدخول إلى البوابة</Link>
        </div>
        <p className="sg-help">لأي استفسار راسل الإدارة من «المحادثات» داخل البوابة.</p>
      </div>
    </main>
  );
}
