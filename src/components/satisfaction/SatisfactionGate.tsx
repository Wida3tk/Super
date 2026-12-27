"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { COMMENT_MAX, monthLabel, QUESTIONS, SCALE, type SurveyRole } from "@/lib/satisfaction/model";
import "@/styles/satisfaction.css";

/** The monthly survey over the portal. Once the month has ended it stays until it is sent. */
export default function SatisfactionGate({ role, month, required, supervisorName }: { role: SurveyRole; month: string; required: boolean; supervisorName: string }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const sent = useRef(false);
  const [scores, setScores] = useState<Record<string, number>>({});
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [thanks, setThanks] = useState(false);
  const questions = QUESTIONS[role];
  const left = questions.filter((q) => !scores[q.key]).length;
  const laterKey = `satisfaction-later-${role}-${month}`;

  useEffect(() => {
    let later = false;
    try { later = !required && sessionStorage.getItem(laterKey) === "1"; } catch { /* storage blocked */ }
    if (!later && !dialog.current?.open) dialog.current?.showModal();
  }, [required, laterKey]);

  const postpone = () => {
    try { sessionStorage.setItem(laterKey, "1"); } catch { /* storage blocked */ }
    dialog.current?.close();
  };
  // Browsers let a second Escape close any dialog, so a required one opens again.
  const onClose = () => { if (required && !sent.current) dialog.current?.showModal(); };

  async function send() {
    setBusy(true);
    setError("");
    const response = await fetch("/api/satisfaction", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role, month, scores, comment }) }).catch(() => null);
    const data = await response?.json().catch(() => ({}));
    setBusy(false);
    // Already sent from another tab counts as done.
    if (response?.ok || data?.error === "NOT_DUE") { sent.current = true; setThanks(true); }
    else setError(response?.status === 401 ? "انتهت الجلسة. سجّل الدخول من جديد." : data?.error === "INCOMPLETE" ? "أجب عن جميع الأسئلة أولًا." : "تعذر الإرسال، حاول مرة أخرى.");
  }
  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    window.location.href = "/ar/login";
  }

  return (
    <dialog ref={dialog} className="sat" dir="rtl" aria-labelledby="sat-title" onClose={onClose} onCancel={(e) => { if (required && !sent.current) e.preventDefault(); }}>
      {thanks ? (
        <div className="sat-thanks">
          <h2 id="sat-title">شكرًا لك</h2>
          <p>وصل تقييمك إلى الإدارة.</p>
          <button type="button" className="sat-send" autoFocus onClick={() => { dialog.current?.close(); router.refresh(); }}>متابعة</button>
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <h2 id="sat-title">{role === "trainee" ? "كيف كان إشرافك" : "كيف كانت تجربتك"} في {monthLabel(month)}؟</h2>
          <p className="sat-intro">
            {role === "trainee"
              ? <>قيّم تجربتك مع <b>{supervisorName || "مشرفك"}</b>. تصل إجابتك إلى الإدارة باسمك، ولا يطّلع عليها مشرفك.</>
              : "قيّم تجربتك كمشرف هذا الشهر. تصل إجابتك إلى الإدارة باسمك، ولا يطّلع عليها المتدربون."}
          </p>
          {required && <p className="sat-required">انتهى الشهر، ونحتاج تقييمك قبل المتابعة. لن يأخذ أكثر من دقيقة.</p>}
          {questions.map((q) => (
            <fieldset key={q.key}>
              <legend>{q.text}</legend>
              <div className="sat-scale">
                {SCALE.map((label, i) => (
                  <label key={label} className={scores[q.key] === i + 1 ? "is-on" : ""}>
                    <input type="radio" name={q.key} checked={scores[q.key] === i + 1} onChange={() => setScores((s) => ({ ...s, [q.key]: i + 1 }))} />
                    <b>{i + 1}</b><span>{label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <label className="sat-comment">ملاحظاتك أو اقتراحاتك، اختياري
            <textarea maxLength={COMMENT_MAX} value={comment} onChange={(e) => setComment(e.target.value)} />
          </label>
          {error && <p role="alert" className="sat-error">{error}</p>}
          <div className="sat-actions">
            <button type="submit" className="sat-send" disabled={busy || left > 0}>{busy ? "جارٍ الإرسال…" : "إرسال التقييم"}</button>
            {left > 0 && <span className="sat-left">{left === 1 ? "بقي سؤال واحد" : left === 2 ? "بقي سؤالان" : `بقيت ${left} أسئلة`}</span>}
            <button type="button" className="sat-later" onClick={required ? logout : postpone}>{required ? "تسجيل الخروج" : "لاحقًا"}</button>
          </div>
        </form>
      )}
    </dialog>
  );
}
