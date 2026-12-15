"use client";

import { useEffect, useState } from "react";

type Slot = { id: string; date: string; time: string };
type Supervisor = { id: string; name: string; title: string; slots: Slot[] };

const ERRORS: Record<string, string> = {
  SLOT_NOT_AVAILABLE: "هذا الموعد لم يعد متاحًا، اختر موعدًا آخر.",
  ALREADY_HAS_BOOKING: "لديك مقابلة محجوزة بالفعل.",
  INTERVIEW_LIMIT_REACHED: "استُخدمت المقابلتان المشمولتان. راسل المرشد الأكاديمي.",
  NO_SEATS_AVAILABLE: "لا توجد مقاعد متاحة لدى هذا المشرف حاليًا.",
  FORBIDDEN: "هذا المشرف غير متاح لطلبك.",
  INTERVIEWS_PAUSED: "الحجز غير متاح لطلبك حاليًا. راسل المرشد الأكاديمي.",
  TOO_MANY_ATTEMPTS: "محاولات كثيرة، حاول بعد قليل.",
};
const dayLabel = (date: string) =>
  new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
const timeLabel = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "ص" : "م"}`;
};

/** Booking the paid initial interview with the supervisors the request allows. */
export default function IntakeBooking({ again = false }: { again?: boolean }) {
  const [supervisors, setSupervisors] = useState<Supervisor[] | null>(null);
  const [picked, setPicked] = useState("");
  const [slot, setSlot] = useState<Slot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/trainee/intake", { cache: "no-store" }).then((r) => r.json()).then((data) => {
      if (!active) return;
      setSupervisors(data.supervisors || []);
      if (data.supervisors?.length === 1) setPicked(data.supervisors[0].id);
    }).catch(() => active && setSupervisors([]));
    return () => { active = false; };
  }, []);

  const book = async () => {
    if (!slot || !picked) return;
    setBusy(true); setError("");
    const res = await fetch("/api/trainee/intake", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "book", supervisorId: picked, slotId: slot.id }) });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) { window.location.reload(); return; }
    setBusy(false);
    setError(ERRORS[data.error] || "تعذّر الحجز، حاول مرة أخرى.");
  };

  const chosen = supervisors?.find((s) => s.id === picked);
  const days = chosen ? [...new Set(chosen.slots.map((s) => s.date))] : [];

  return (
    <div className="intake-book">
      <h2>{again ? "احجز مقابلة مع مشرف آخر" : "احجز مقابلتك الأولية"}</h2>
      <p>{again ? "تشمل الرسوم مقابلتين أوليتين، اختر مشرفًا وموعدًا مناسبًا." : "طلبك مؤكد. اختر المشرف ثم الموعد المناسب لك، ويصلك رابط الاجتماع على بريدك."}</p>
      {supervisors === null ? <p className="intake-muted">جارٍ تحميل المواعيد…</p>
        : supervisors.length === 0 ? <p className="intake-muted">لا توجد مواعيد متاحة الآن لدى المشرفين المحددين لطلبك. راسل المرشد الأكاديمي في الأسفل وسنرتب لك موعدًا.</p>
        : <>
          <div className="intake-sups" role="radiogroup" aria-label="المشرف">
            {supervisors.map((s) => (
              <button key={s.id} type="button" role="radio" aria-checked={picked === s.id} className={picked === s.id ? "is-on" : ""} onClick={() => { setPicked(s.id); setSlot(null); }}>
                <strong>{s.name}</strong>{s.title && <span>{s.title}</span>}<small>{s.slots.length} موعد متاح</small>
              </button>
            ))}
          </div>
          {chosen && days.map((day) => (
            <div key={day} className="intake-day">
              <h3>{dayLabel(day)}</h3>
              <div className="intake-slots">
                {chosen.slots.filter((s) => s.date === day).map((s) => (
                  <button key={s.id} type="button" aria-pressed={slot?.id === s.id} className={slot?.id === s.id ? "is-on" : ""} onClick={() => setSlot(s)}>{timeLabel(s.time)}</button>
                ))}
              </div>
            </div>
          ))}
          {error && <p className="intake-error" role="alert">{error}</p>}
          <button type="button" className="intake-confirm" disabled={!slot || busy} onClick={book}>
            {busy ? "جارٍ الحجز…" : slot ? `تأكيد الحجز: ${dayLabel(slot.date)} ${timeLabel(slot.time)}` : "اختر موعدًا"}
          </button>
        </>}
      <style>{`
        .intake-book{text-align:right}
        .intake-book h2{color:#001442;font-size:22px;text-align:center;margin:0 0 6px}
        .intake-book>p{color:#64748B;line-height:1.8;text-align:center;margin:0 0 18px}
        .intake-muted{color:#64748B;text-align:center}
        .intake-sups{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px;margin-bottom:16px}
        .intake-sups button{display:grid;gap:2px;text-align:right;border:1px solid #D5DEEA;background:#fff;border-radius:14px;padding:12px 14px;cursor:pointer;font:inherit}
        .intake-sups button.is-on{border-color:#0D40FC;box-shadow:0 0 0 3px #E4EBFF}
        .intake-sups strong{color:#001442}.intake-sups span,.intake-sups small{color:#64748B;font-size:13px}
        .intake-day h3{font-size:15px;color:#334155;margin:14px 0 8px}
        .intake-slots{display:flex;flex-wrap:wrap;gap:8px}
        .intake-slots button{border:1px solid #D5DEEA;background:#fff;border-radius:10px;padding:8px 14px;cursor:pointer;font:inherit;color:#001442}
        .intake-slots button.is-on{background:#0D40FC;border-color:#0D40FC;color:#fff}
        .intake-error{color:#B42318;text-align:center}
        .intake-confirm{display:block;width:100%;margin-top:18px;border:0;border-radius:12px;padding:14px;background:#0D40FC;color:#fff;font-weight:800;font:inherit;cursor:pointer}
        .intake-confirm:disabled{opacity:.5;cursor:default}
      `}</style>
    </div>
  );
}
