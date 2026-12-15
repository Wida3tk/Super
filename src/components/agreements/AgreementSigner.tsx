"use client";

import { useCallback, useEffect, useState } from "react";
import SignaturePad from "./SignaturePad";
import PdfPages from "./PdfPages";
import "@/styles/agreements.css";

type View = {
  role: "trainee" | "supervisor";
  step: "accept_quote" | "sign" | "pay" | "waiting" | "held" | "done" | "expired" | "cancelled";
  status: string;
  statusLabel: string;
  name: string;
  quoteNo: string;
  agreementNo: string;
  html: string;
  hasQuote: boolean;
  paymentLink: string;
  /** An agreement uploaded by finance: shown as its PDF and signed by its hash. */
  uploaded?: boolean;
  fileSha?: string;
};

const TRAINEE_STEPS = ["عرض السعر", "توقيع الاتفاقية", "توقيع المشرف", "السداد"];

/** The signer's page, opened from the emailed link: read, then accept the quote or sign the agreement. */
export default function AgreementSigner({ token }: { token: string }) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [signature, setSignature] = useState("");
  const [agree, setAgree] = useState(false);
  const [nationalId, setNationalId] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/agreements?t=${encodeURIComponent(token)}`, { cache: "no-store" });
    if (!res.ok) return setError("الرابط غير صالح أو انتهت صلاحيته. تواصل مع إدارة سلوكيرا على info@sulukera.com.");
    setView(await res.json());
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  const submit = async () => {
    if (!view) return;
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/agreements", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t: token, action: view.step === "accept_quote" ? "accept_quote" : "sign", signature, agree, nationalId, fileSha: view.fileSha || "" }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: data.message || "تعذّر الحفظ. حاول مرة أخرى." });
    setSignature("");
    setAgree(false);
    setView(data);
    setMsg({ ok: true, text: view.step === "accept_quote" ? `شكرًا، وصلت موافقتك على العرض، ووصلتك نسخة منه على بريدك. ${data.step === "held" ? "سنرسل لك اتفاقية الإشراف للتوقيع قريبًا." : "الخطوة التالية: توقيع الاتفاقية بالأسفل."}` : "شكرًا، تم حفظ توقيعك." });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  if (error) return <main className="as" dir="rtl"><Top /><div className="as-msg"><h1>تعذّر فتح الرابط</h1><p>{error}</p></div></main>;
  if (!view) return <main className="as" dir="rtl"><Top /><div className="as-msg"><p>جارٍ التحميل…</p></div></main>;

  const stepIndex = view.step === "accept_quote" ? 0 : (view.step === "sign" || view.step === "held") && view.role === "trainee" ? 1 : view.step === "pay" ? 3 : view.status === "supervisor_signing" ? 2 : -1;
  const canSubmit = !!signature && agree && (view.step !== "accept_quote" || /^[12]\d{9}$/.test(nationalId)) && !busy;
  const pdfLink = (kind: string) => `/api/agreements/pdf?t=${encodeURIComponent(token)}&kind=${kind}`;

  return (
    <main className="as" dir="rtl" lang="ar">
      <Top />
      <div className="as-wrap">
        {view.role === "trainee" && view.step !== "cancelled" && (
          <ol className="as-steps" aria-label="المراحل">
            {TRAINEE_STEPS.map((s, i) => <li key={s} className={i === stepIndex ? "is-on" : stepIndex === -1 || i < stepIndex ? "is-done" : ""}>{s}</li>)}
          </ol>
        )}
        {msg && <p className={`ag-note ${msg.ok ? "is-ok" : "is-bad"}`} role="status">{msg.text}</p>}

        {view.step === "cancelled" && <div className="as-msg"><h1>أُلغي هذا العرض</h1><p>تواصل مع إدارة سلوكيرا على info@sulukera.com إذا احتجت عرضًا جديدًا.</p></div>}
        {view.step === "expired" && <div className="as-msg"><h1>انتهت صلاحية العرض</h1><p>تواصل مع إدارة سلوكيرا على info@sulukera.com لإرسال عرض محدّث.</p></div>}
        {view.step === "waiting" && <p className="ag-note is-info">{view.statusLabel}. سيصلك إيميل عند اكتمال الخطوات.</p>}
        {view.step === "held" && (
          <>
            <p className="ag-note is-info">وصلتنا موافقتك على عرض السعر. سنرسل لك اتفاقية الإشراف للتوقيع على بريدك قريبًا.</p>
            {view.hasQuote && <div className="ag-actions"><a className="ag-btn" href={pdfLink("quote")}>تحميل عرض السعر</a></div>}
          </>
        )}
        {view.step === "done" && <p className="ag-note is-ok">{view.role === "trainee" ? "اكتملت الاتفاقية واعتُمدت، ووصلت النسخة النهائية ورابط تفعيل حسابك إلى بريدك." : "اكتملت الاتفاقية واعتمدتها الإدارة، ووصلت النسخة النهائية إلى بريدك."}</p>}
        {view.step === "pay" && (
          <section className="as-sign" aria-labelledby="as-pay-h">
            <h2 id="as-pay-h">السداد</h2>
            {view.paymentLink ? (
              <>
                <p>اكتملت التواقيع. ادفع القسط الأول من الرابط التالي، وبعد تأكيد السداد تصلك الاتفاقية المعتمدة ورابط تفعيل حسابك.</p>
                <div className="ag-actions" style={{ marginTop: 0 }}><a className="ag-btn is-primary" href={view.paymentLink} target="_blank" rel="noopener noreferrer">ادفع الآن</a></div>
              </>
            ) : (
              <p>اكتملت التواقيع. سيصلك رابط السداد على بريدك قريبًا، وبعد تأكيد السداد تصلك الاتفاقية المعتمدة ورابط تفعيل حسابك.</p>
            )}
          </section>
        )}

        {view.uploaded && <PdfPages url={pdfLink("document")} title="اتفاقية خدمة الإشراف" />}
        {view.html && <iframe className="as-doc" title={view.step === "accept_quote" ? "عرض السعر" : "اتفاقية خدمة الإشراف"} srcDoc={view.html} sandbox="" />}

        {(view.step === "waiting" || view.step === "done" || view.step === "pay") && (
          <div className="ag-actions">
            {view.hasQuote && <a className="ag-btn" href={pdfLink("quote")}>تحميل عرض السعر</a>}
            <a className="ag-btn" href={pdfLink("agreement")}>تحميل الاتفاقية</a>
          </div>
        )}

        {(view.step === "accept_quote" || view.step === "sign") && (
          <section className="as-sign" aria-labelledby="as-sign-h">
            <h2 id="as-sign-h">{view.step === "accept_quote" ? "الموافقة على عرض السعر" : `توقيع ${view.role === "trainee" ? "المتدرب" : "المشرف"}: ${view.name}`}</h2>
            {view.step === "accept_quote" && (
              <label>رقم الهوية الوطنية أو الإقامة (يظهر في الاتفاقية)
                <input type="text" inputMode="numeric" autoComplete="off" maxLength={10} value={nationalId} onChange={(e) => setNationalId(e.target.value.replace(/\D/g, ""))} />
              </label>
            )}
            <SignaturePad onChange={setSignature} />
            <label className="as-check">
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              <span>{view.step === "accept_quote" ? "أقرّ بالاطلاع على عرض السعر والموافقة عليه." : "أقرّ بأنني اطلعت على اتفاقية خدمة الإشراف وأوافق على جميع ما ورد فيها، وأن توقيعي الإلكتروني ملزم."}</span>
            </label>
            <div className="ag-actions" style={{ marginTop: 0 }}>
              <button type="button" className="ag-btn is-primary" disabled={!canSubmit} onClick={submit}>{busy ? "جارٍ الحفظ…" : view.step === "accept_quote" ? "أوافق على العرض" : "وقّع الاتفاقية"}</button>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}

function Top() {
  return <header className="as-top"><img src="/logo.svg" alt="سلوكيرا" /><span>منصة الإشراف</span></header>;
}
