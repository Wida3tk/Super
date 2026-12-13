"use client";

import "@/styles/supervision-booking.css";
import { useState } from "react";
import { arabicDate, DURATIONS, durationLabel, riyadhNow, timeLabel, type Appointment, type Slot } from "@/lib/supervisionBooking/model";
import AppointmentList from "./AppointmentList";
import { useSupervisionBooking } from "./useSupervisionBooking";
import DateRangeFields, { emptyRange, type DateRange } from "@/components/scheduling/DateRangeFields";

type Data = { open: boolean; appointments: Appointment[]; slots: Slot[]; trainees: { id: string; name: string }[] };
type Msg = { ok: boolean; text: string } | null;

function Message({ m }: { m?: Msg }) {
  return m ? <div className={`sb-msg ${m.ok ? "ok" : "err"}`} role="status">{m.text}</div> : null;
}

/** Supervisor side: optional self-booking, open slots, and scheduling a session with a trainee. */
export default function SupervisionScheduler() {
  const { data, error, busy, run } = useSupervisionBooking<Data>("supervisor");
  const today = riyadhNow().date;
  const [slotForm, setSlotForm] = useState({ from: "16:00", to: "19:00", duration: "1", meetLink: "" });
  const [range, setRange] = useState<DateRange>(emptyRange);
  const [plan, setPlan] = useState({ traineeId: "", date: "", time: "16:00", duration: "1", meetLink: "", notes: "" });
  const [msg, setMsg] = useState<{ top?: Msg; slots?: Msg; plan?: Msg }>({});

  if (error) return <div className="sb"><div className="sb-msg err">{error}</div></div>;
  if (!data) return <div className="sb"><div className="sb-empty">جارٍ التحميل…</div></div>;

  const say = (key: "top" | "slots" | "plan", ok: boolean, text: string) => setMsg((m) => ({ ...m, [key]: { ok, text } }));

  const toggle = async () => {
    const r = await run({ action: "set_open", open: !data.open });
    say("top", r.ok, r.ok ? (data.open ? "أوقفت الحجز الذاتي. الجلسات المحجوزة باقية." : "صار متدربوك يقدرون يحجزون من مواعيدك المتاحة.") : r.error);
  };

  const addSlots = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await run({ action: "add_slots", ...slotForm, date: range.from, toDate: range.to, weekdays: range.weekdays, duration: Number(slotForm.duration) });
    if (!r.ok) return say("slots", false, r.error);
    setRange(emptyRange());
    say("slots", true, `أُضيف ${r.created} موعد في ${r.days} يوم${r.skipped ? `، وتُرك ${r.skipped} لتعارضه مع موعد آخر` : ""}.`);
  };

  const schedule = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = await run({ action: "schedule", ...plan, duration: Number(plan.duration) });
    if (!r.ok) return say("plan", false, r.error);
    say("plan", true, "جُدولت الجلسة ووصل المتدرب إشعار وإيميل.");
    setPlan((p) => ({ ...p, notes: "" }));
  };

  const cancel = async (a: Appointment) => {
    const reason = window.prompt(`إلغاء جلسة ${a.traineeName} يوم ${arabicDate(a.date)}؟ اكتب السبب (اختياري):`);
    if (reason === null) return;
    const r = await run({ action: "cancel", id: a.id, reason });
    say("top", r.ok, r.ok ? "أُلغيت الجلسة وأُبلغ المتدرب." : r.error);
  };

  const link = async (a: Appointment) => {
    const value = window.prompt("رابط الجلسة (Google Meet أو Zoom):", a.meetLink || "");
    if (value === null) return;
    const r = await run({ action: "set_link", id: a.id, meetLink: value });
    say("top", r.ok, r.ok ? "حُفظ الرابط." : r.error);
  };

  const status = async (a: Appointment, s: "completed" | "missed") => {
    const r = await run({ action: "set_status", id: a.id, status: s });
    say("top", r.ok, r.ok ? "حُفظت الحالة. سجّل الجلسة في ملف المتدرب كالمعتاد لتُحتسب ساعاتها." : r.error);
  };

  const byDay = data.slots.reduce<Record<string, Slot[]>>((acc, s) => ((acc[s.date] ||= []).push(s), acc), {});

  return (
    <div className="sb" dir="rtl">
      <section className="sb-card">
        <div className="sb-toggle">
          <div>
            <h3>جلسات الإشراف</h3>
            <p className="sb-hint" style={{ margin: 0 }}>
              اختياري: تقدر تجدول الجلسة مع المتدرب بنفسك، أو تفتح مواعيد يحجز منها متدربوك مباشرة. الجلسة بعد انعقادها تُسجّل في ملف المتدرب كالمعتاد.
            </p>
          </div>
          <button type="button" role="switch" aria-checked={data.open} className="sb-switch" disabled={busy} onClick={toggle}>
            <i aria-hidden="true" />
            {data.open ? "الحجز الذاتي مفعّل" : "الحجز الذاتي متوقف"}
          </button>
        </div>
        <Message m={msg.top} />
      </section>

      <section className="sb-card">
        <h3>الجلسات</h3>
        <p className="sb-hint">القادمة أولًا. بعد موعد الجلسة حدّد إن كانت تمت.</p>
        <AppointmentList items={data.appointments} viewer="supervisor" busy={busy} onCancel={cancel} onStatus={status} onLink={link} />
      </section>

      <section className="sb-card">
        <h3>جدولة جلسة مع متدرب</h3>
        <p className="sb-hint">يصل المتدرب إشعار في لوحته وإيميل بالموعد.</p>
        {data.trainees.length ? (
          <form onSubmit={schedule}>
            <div className="sb-grid">
              <label className="sb-field">المتدرب
                <select required value={plan.traineeId} onChange={(e) => setPlan({ ...plan, traineeId: e.target.value })}>
                  <option value="">اختر</option>
                  {data.trainees.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </label>
              <label className="sb-field">التاريخ<input type="date" required min={today} value={plan.date} onChange={(e) => setPlan({ ...plan, date: e.target.value })} /></label>
              <label className="sb-field">الوقت<input type="time" required step={300} value={plan.time} onChange={(e) => setPlan({ ...plan, time: e.target.value })} /></label>
              <label className="sb-field">المدة
                <select value={plan.duration} onChange={(e) => setPlan({ ...plan, duration: e.target.value })}>
                  {DURATIONS.map((d) => <option key={d} value={d}>{durationLabel(d)}</option>)}
                </select>
              </label>
              <label className="sb-field">رابط الجلسة (اختياري)<input type="url" dir="ltr" placeholder="https://" value={plan.meetLink} onChange={(e) => setPlan({ ...plan, meetLink: e.target.value })} /></label>
              <label className="sb-field">ملاحظة (اختياري)<input value={plan.notes} maxLength={500} onChange={(e) => setPlan({ ...plan, notes: e.target.value })} /></label>
            </div>
            <div style={{ marginTop: 12 }}><button className="sb-btn" disabled={busy}>جدولة الجلسة</button></div>
          </form>
        ) : (
          <div className="sb-empty">لا يوجد متدربون نشطون معك حاليًا.</div>
        )}
        <Message m={msg.plan} />
      </section>

      <section className="sb-card">
        <h3>مواعيدك المتاحة للحجز</h3>
        <p className="sb-hint">
          {data.open ? "يشوفها متدربوك فقط ويحجزون منها مباشرة." : "تقدر تجهزها الآن؛ تظهر لمتدربيك بعد تفعيل الحجز الذاتي."} يُقسّم النطاق إلى مواعيد متتالية بالمدة المختارة.
        </p>
        <form onSubmit={addSlots}>
          <div className="sb-grid">
            <div className="sb-range"><DateRangeFields value={range} onChange={setRange} min={today} labelClass="sb-field" /></div>
            <label className="sb-field">من<input type="time" required step={300} value={slotForm.from} onChange={(e) => setSlotForm({ ...slotForm, from: e.target.value })} /></label>
            <label className="sb-field">إلى<input type="time" required step={300} value={slotForm.to} onChange={(e) => setSlotForm({ ...slotForm, to: e.target.value })} /></label>
            <label className="sb-field">مدة كل جلسة
              <select value={slotForm.duration} onChange={(e) => setSlotForm({ ...slotForm, duration: e.target.value })}>
                {DURATIONS.map((d) => <option key={d} value={d}>{durationLabel(d)}</option>)}
              </select>
            </label>
            <label className="sb-field">رابط ثابت (اختياري)<input type="url" dir="ltr" placeholder="https://" value={slotForm.meetLink} onChange={(e) => setSlotForm({ ...slotForm, meetLink: e.target.value })} /></label>
            <div><button className="sb-btn" disabled={busy}>إضافة المواعيد</button></div>
          </div>
        </form>
        <Message m={msg.slots} />
        <div className="sb-days" style={{ marginTop: 14 }}>
          {Object.keys(byDay).length === 0 && <div className="sb-empty">لا توجد مواعيد متاحة قادمة.</div>}
          {Object.entries(byDay).map(([day, list]) => (
            <div className="sb-day" key={day}>
              <h4>{arabicDate(day)}</h4>
              <div className="sb-slots">
                {list.map((s) => (
                  <span key={s.id} className="sb-item" style={{ padding: "6px 10px" }}>
                    {timeLabel(s.time)} <small style={{ display: "inline", marginInlineStart: 4 }}>{durationLabel(s.duration)}</small>
                    <button type="button" className="sb-btn danger small" disabled={busy} aria-label={`حذف موعد ${timeLabel(s.time)}`}
                      onClick={async () => { const r = await run({ action: "delete_slot", id: s.id }); if (!r.ok) say("slots", false, r.error); }}>حذف</button>
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
