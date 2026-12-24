"use client";

import { useCallback, useEffect, useState } from "react";
import { addDays, arabicDay, riyadhToday } from "@/lib/trainee/leave";
import { bookedText, leaveError, leavePeriod, needsCover, NOTICE_DAYS, REQUEST_STATUS, type SupervisorLeaveRequest } from "@/lib/supervisor/leave";
import "@/styles/meetings.css";
import "@/styles/leave.css";

type Data = { requests: SupervisorLeaveRequest[]; booked: { id: string; sessions: number; interviews: number } | null; canRequest: boolean };
const EMPTY = { from: "", until: "", reason: "", coverage: "" };

/** The supervisor's leave: ask for one, follow the decision, and see what is booked during it. */
export default function SupervisorLeave({ onOpenCalendar }: { onOpenCalendar: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(() => fetch("/api/supervisor/leave", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : Promise.reject())).then((d) => { setData(d); setFailed(false); }).catch(() => setFailed(true)), []);
  useEffect(() => { void load(); }, [load]);

  const today = riyadhToday();
  const both = Boolean(form.from && form.until && form.until > form.from);
  const cover = both && needsCover(form.from, form.until);
  const short = Boolean(form.from) && form.from < addDays(today, NOTICE_DAYS);

  async function send(body: Record<string, string>, done: string) {
    setBusy(true);
    setNote(null);
    try {
      const r = await fetch("/api/supervisor/leave", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      setNote({ ok: r.ok, text: r.ok ? done : leaveError(d.error) });
      if (r.ok) { setForm(EMPTY); await load(); }
    } catch {
      setNote({ ok: false, text: leaveError() });
    }
    setBusy(false);
  }

  if (!data) return <p className="mt-empty">{failed ? "تعذّر تحميل الإجازات. حدّث الصفحة." : "جارٍ التحميل…"}</p>;
  return (
    <div className="mt lv" dir="rtl">
      {note && <p className={`mt-note ${note.ok ? "is-ok" : "is-bad"}`} role="status">{note.text}</p>}
      {data.canRequest ? (
        <form className="mt-card mt-form" onSubmit={(e) => { e.preventDefault(); void send(form, "وصل طلبك للإدارة، ويصلك القرار بالبريد."); }}>
          <h3>طلب إجازة</h3>
          <label>أول يوم إجازة<input type="date" required min={today} value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} /></label>
          <label>تاريخ العودة للعمل<input type="date" required min={form.from ? addDays(form.from, 1) : today} value={form.until} onChange={(e) => setForm({ ...form, until: e.target.value })} /></label>
          {both && <p className="lv-hint lv-wide">إجازتك {leavePeriod(form.from, form.until)}، وعودتك {arabicDay(form.until)}.</p>}
          {short && <p className="lv-warn lv-wide">المطلوب تقديم الطلب قبل أسبوع. تقدر ترسله الآن، ويظهر للإدارة كطلب عاجل.</p>}
          <label className="lv-wide">السبب<textarea required maxLength={500} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></label>
          <label className="lv-wide">{cover ? "ترتيب التغطية لمتدربيك، مطلوب لأن الإجازة أطول من أسبوعين" : "ترتيب التغطية لمتدربيك إن وُجد"}
            <textarea required={cover} maxLength={500} value={form.coverage} onChange={(e) => setForm({ ...form, coverage: e.target.value })} /></label>
          <p className="lv-hint lv-wide">بعد الاعتماد يتوقف الحجز عليك في أيام الإجازة، ويصل متدربيك النشطين إشعار بموعدها.</p>
          <div className="mt-actions"><button className="is-primary" disabled={busy}>{busy ? "جارٍ الإرسال…" : "إرسال الطلب"}</button></div>
        </form>
      ) : <p className="lv-hint">تقدر تقدّم طلبًا جديدًا بعد انتهاء طلبك أو إجازتك الحالية.</p>}

      <section className="mt-card">
        <h3>طلباتي</h3>
        {!data.requests.length ? <p className="mt-empty">ما قدّمت أي طلب إجازة.</p> : (
          <ul className="mt-list">{data.requests.map((r) => {
            const booked = data.booked?.id === r.id ? data.booked : null;
            return (
              <li key={r.id}>
                <div className="mt-admin-main">
                  <strong>{leavePeriod(r.from, r.until)}</strong>
                  <small>العودة {arabicDay(r.until)}</small>
                  <p className="lv-line">{r.reason}</p>
                  {r.adminNote && <p className="lv-line"><b>ملاحظة الإدارة:</b> {r.adminNote}</p>}
                  {booked && booked.sessions + booked.interviews > 0 && (
                    <p className="lv-warn">محجوز عليك خلالها: {bookedText(booked)}. الإجازة ما تلغيها، فغيّر مواعيدها أو ألغها.</p>
                  )}
                  {booked && booked.sessions + booked.interviews > 0 && <div className="mt-actions"><button type="button" onClick={onOpenCalendar}>فتح التقويم</button></div>}
                </div>
                <span className={`mt-state is-${r.endedAt ? "ended" : r.status}`}>{r.endedAt ? "انتهت قبل موعدها" : REQUEST_STATUS[r.status]}</span>
                {r.status === "pending" && <button type="button" className="is-danger" disabled={busy} onClick={() => void send({ action: "cancel", id: r.id }, "ألغيت الطلب.")}>إلغاء الطلب</button>}
              </li>
            );
          })}</ul>
        )}
      </section>
    </div>
  );
}
