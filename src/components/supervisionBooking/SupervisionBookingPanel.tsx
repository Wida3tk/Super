"use client";

import { leavePeriod } from "@/lib/supervisor/leave";
import "@/styles/supervision-booking.css";
import { useState } from "react";
import { arabicDate, durationLabel, timeLabel, type Appointment } from "@/lib/supervisionBooking/model";
import AppointmentList from "./AppointmentList";
import { useSupervisionBooking } from "./useSupervisionBooking";

type OpenSlot = { id: string; date: string; time: string; duration: number };
type Data = { supervisorName: string; open: boolean; appointments: Appointment[]; slots: OpenSlot[]; leave?: { from: string; until: string } | null };

/** Trainee side: their sessions, and booking an open slot when the supervisor allows it. */
export default function SupervisionBookingPanel() {
  const { data, error, busy, run } = useSupervisionBooking<Data>("trainee");
  const [picked, setPicked] = useState<OpenSlot | null>(null);
  const [notes, setNotes] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  if (error) return <div className="sb"><div className="sb-msg err">{error}</div></div>;
  if (!data) return <div className="sb"><div className="sb-empty">جارٍ التحميل…</div></div>;

  const book = async () => {
    if (!picked) return;
    const r = await run({ action: "book", slotId: picked.id, notes });
    setMsg({ ok: r.ok, text: r.ok ? `تم الحجز: ${arabicDate(picked.date)} الساعة ${timeLabel(picked.time)}. وصل مشرفك إشعار بالحجز.` : r.error });
    if (r.ok) { setPicked(null); setNotes(""); }
  };

  const cancel = async (a: Appointment) => {
    const reason = window.prompt(`إلغاء جلستك يوم ${arabicDate(a.date)} الساعة ${timeLabel(a.time)}؟ اكتب السبب (اختياري):`);
    if (reason === null) return;
    const r = await run({ action: "cancel", id: a.id, reason });
    setMsg({ ok: r.ok, text: r.ok ? "أُلغيت الجلسة وأُبلغ مشرفك." : r.error });
  };

  const byDay = data.slots.reduce<Record<string, OpenSlot[]>>((acc, s) => ((acc[s.date] ||= []).push(s), acc), {});

  return (
    <div className="sb" dir="rtl">
      {msg && <div className={`sb-msg ${msg.ok ? "ok" : "err"}`} role="status">{msg.text}</div>}
      <section className="sb-card">
        <h3>جلساتي مع المشرف</h3>
        <p className="sb-hint">الجلسات اللي حجزتها أو جدولها مشرفك. تُحتسب ساعاتها بعد ما يسجّلها المشرف في ملفك.</p>
        <AppointmentList items={data.appointments} viewer="trainee" busy={busy} onCancel={cancel} />
      </section>

      <section className="sb-card">
        <h3>احجز جلسة إشراف</h3>
        {data.leave && <p className="sb-hint">{data.supervisorName} في إجازة {leavePeriod(data.leave.from, data.leave.until)}، ولا حجز في هذه الأيام.</p>}
        {!data.open ? (
          <div className="sb-empty">
            {data.supervisorName ? `الحجز المباشر غير مفعّل لدى ${data.supervisorName}؛ يجدول الجلسات معك مباشرة.` : "يتاح الحجز بعد تعيين مشرف لك."}
          </div>
        ) : !data.slots.length ? (
          <div className="sb-empty">لا توجد مواعيد متاحة حاليًا لدى {data.supervisorName}. تُضاف المواعيد الجديدة هنا أول بأول.</div>
        ) : (
          <>
            <p className="sb-hint">اختر موعدًا من مواعيد {data.supervisorName} المتاحة.</p>
            <div className="sb-days">
              {Object.entries(byDay).map(([day, list]) => (
                <div className="sb-day" key={day}>
                  <h4>{arabicDate(day)}</h4>
                  <div className="sb-slots">
                    {list.map((s) => (
                      <button type="button" key={s.id} className="sb-slot" aria-pressed={picked?.id === s.id} onClick={() => setPicked(s)}>
                        {timeLabel(s.time)}<small>· {durationLabel(s.duration)}</small>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            {picked && (
              <div className="sb-confirm">
                <b>{arabicDate(picked.date)} · {timeLabel(picked.time)} · {durationLabel(picked.duration)}</b>
                <label className="sb-field">ملاحظة للمشرف (اختياري)
                  <textarea value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} placeholder="مثال: أبغى نراجع خطة التدخل" />
                </label>
                <div className="sb-actions">
                  <button type="button" className="sb-btn" disabled={busy} onClick={book}>تأكيد الحجز</button>
                  <button type="button" className="sb-btn ghost" disabled={busy} onClick={() => setPicked(null)}>تراجع</button>
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
