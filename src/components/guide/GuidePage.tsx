import Link from "next/link";

export type GuideStep = { title: string; body: string[] };

/** A public, printable step-by-step guide page (supervisors, trainees). */
export default function GuidePage({ locale, audience, intro, steps, closing }: {
  locale: string;
  audience: string;
  intro: string;
  steps: GuideStep[];
  closing: string;
}) {
  return (
    <main className="sg" dir="rtl">
      <style>{`
        .sg{--ink:#001442;--muted:#4A5568;--line:#E2E8F0;--brand:#0D40FC;--bg:#F8FAFC;--card:#fff;min-height:100vh;background:var(--bg);color:var(--ink);font-family:'IBM Plex Sans Arabic',Arial,sans-serif;padding:32px 16px 64px}
        .sg-wrap{max-width:760px;margin:0 auto}
        .sg-head{background:linear-gradient(135deg,#0D40FC,#001442);color:#fff;border-radius:20px;padding:28px 24px;margin-bottom:24px}
        .sg-head small{opacity:.8;font-size:13px}
        .sg-head h1{margin:6px 0 8px;font-size:26px}
        .sg-head p{margin:0;line-height:1.9;opacity:.92}
        .sg-step{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:20px 22px;margin-bottom:14px;display:grid;grid-template-columns:40px 1fr;gap:14px;break-inside:avoid}
        .sg-num{width:36px;height:36px;border-radius:50%;background:rgba(13,64,252,.08);color:var(--brand);display:grid;place-items:center;font-weight:800}
        .sg-step h2{margin:4px 0 8px;font-size:18px}
        .sg-step ul{margin:0;padding-inline-start:18px;color:var(--muted);line-height:1.95;font-size:15px}
        .sg-foot{display:flex;flex-wrap:wrap;gap:10px;margin-top:24px}
        .sg-btn{display:inline-block;background:var(--brand);color:#fff;text-decoration:none;border-radius:12px;padding:12px 20px;font-weight:700}
        .sg-help{color:var(--muted);font-size:14px;line-height:1.9;margin-top:18px}
        @media (max-width:520px){.sg-step{grid-template-columns:1fr}.sg-head h1{font-size:22px}}
        @media print{.sg{padding:0;background:#fff}.sg-foot{display:none}.sg-head{color:#001442;background:none;border:1px solid var(--line)}}
      `}</style>
      <div className="sg-wrap">
        <header className="sg-head">
          <small>واجهة الإشراف الموحدة | سلوكيرا</small>
          <h1>{audience}</h1>
          <p>{intro}</p>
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
          <Link className="sg-btn" href={`/${locale}/login`}>الدخول إلى الواجهة</Link>
        </div>
        <p className="sg-help">{closing}</p>
      </div>
    </main>
  );
}
