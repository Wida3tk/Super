"use client";

import { useCallback, useEffect, useState } from "react";
import SignaturePad from "@/components/agreements/SignaturePad";
import "@/styles/agreements.css";

type View = { step: "sign" | "done" | "closed"; name: string; docNo: string; program: string; statusLabel: string; html: string };

/** The trainee reviews the financial clearance, agrees and draws a signature; then downloads the signed copy. */
export default function ClearanceSigner({ token }: { token: string }) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [signature, setSignature] = useState("");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/clearance?t=${encodeURIComponent(token)}`, { cache: "no-store" });
    if (!res.ok) return setError("الرابط غير صالح أو انتهت صلاحيته. تواصل مع إدارة سلوكيرا على info@sulukera.com.");
    setView(await res.json());
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  const submit = async () => {
    setBusy(true);
    setMsg(null);
    const res = await fetch("/api/clearance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ t: token, signature, agree }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: data.message || "تعذّر الحفظ. حاول مرة أخرى." });
    setView(data);
    setMsg({ ok: true, text: "شكرًا، تم توقيع المخالصة، ووصلتك نسخة منها على بريدك." });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const top = <header className="as-top"><img src="/logo.svg" alt="سلوكيرا" /><span>منصة الإشراف</span></header>;
  if (error) return <main className="as" dir="rtl">{top}<div className="as-msg"><h1>تعذّر فتح الرابط</h1><p>{error}</p></div></main>;
  if (!view) return <main className="as" dir="rtl">{top}<div className="as-msg"><p>جارٍ التحميل…</p></div></main>;

  return (
    <main className="as" dir="rtl" lang="ar">
      {top}
      <div className="as-wrap">
        {msg && <p className={`ag-note ${msg.ok ? "is-ok" : "is-bad"}`} role="status">{msg.text}</p>}
        {view.step === "closed" && <div className="as-msg"><h1>المخالصة غير متاحة</h1><p>{view.statusLabel}. تواصل مع إدارة سلوكيرا على info@sulukera.com.</p></div>}
        {view.step === "done" && !msg && <p className="ag-note is-ok">وقّعت هذه المخالصة، ووصلتك نسخة منها على بريدك.</p>}
        {view.html && <iframe className="as-doc" title="المخالصة المالية" srcDoc={view.html} sandbox="" />}
        {view.step === "done" && <div className="ag-actions"><a className="ag-btn is-primary" href={`/api/clearance/pdf?t=${encodeURIComponent(token)}`}>تحميل المخالصة الموقّعة</a></div>}
        {view.step === "sign" && (
          <section className="as-sign" aria-labelledby="cl-sign-h">
            <h2 id="cl-sign-h">توقيع المخالصة: {view.name}</h2>
            <SignaturePad onChange={setSignature} />
            <label className="as-check">
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              <span>أقرّ بأنني اطلعت على المخالصة المالية وأوافق على جميع ما ورد فيها، وأن توقيعي الإلكتروني ملزم.</span>
            </label>
            <div className="ag-actions" style={{ marginTop: 0 }}>
              <button type="button" className="ag-btn is-primary" disabled={!signature || !agree || busy} onClick={submit}>{busy ? "جارٍ الحفظ…" : "وقّع المخالصة"}</button>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
