"use client";

import { arabicDate, durationLabel, endTime, STATUS_LABEL, startsAfterNow, timeLabel, type Appointment } from "@/lib/supervisionBooking/model";

type Props = {
  items: Appointment[];
  viewer: "supervisor" | "trainee";
  busy: boolean;
  onCancel: (a: Appointment) => void;
  onStatus?: (a: Appointment, status: "completed" | "missed") => void;
  onLink?: (a: Appointment) => void;
};

/** Upcoming sessions first, then the last month's history. */
export default function AppointmentList({ items, viewer, busy, onCancel, onStatus, onLink }: Props) {
  const upcoming = items.filter((a) => a.status === "scheduled" && startsAfterNow(a.date, a.time));
  const past = items.filter((a) => !upcoming.includes(a)).reverse();
  const row = (a: Appointment) => {
    const future = startsAfterNow(a.date, a.time);
    const other = viewer === "supervisor" ? a.traineeName : a.supervisorName;
    return (
      <div className="sb-item" key={a.id}>
        <div>
          <b>{arabicDate(a.date)}</b> · {timeLabel(a.time)} – {timeLabel(endTime(a.time, a.duration))}
          <span className={`sb-badge ${a.status}`}>{STATUS_LABEL[a.status]}</span>
          <small>
            {other} · {durationLabel(a.duration)} · {a.createdBy === "trainee" ? "حجزها المتدرب" : "جدولها المشرف"}
            {a.status === "cancelled" && a.cancelledBy ? ` · ألغاها ${a.cancelledBy === "trainee" ? "المتدرب" : "المشرف"}` : ""}
          </small>
          {a.notes && <small>ملاحظة: {a.notes}</small>}
          {a.meetLink && a.status === "scheduled" && (
            <small>
              <a className="sb-link" href={a.meetLink} target="_blank" rel="noopener noreferrer">رابط الجلسة</a>
            </small>
          )}
        </div>
        <div className="sb-actions">
          {a.status === "scheduled" && future && (
            <>
              {onLink && <button type="button" className="sb-btn ghost small" disabled={busy} onClick={() => onLink(a)}>{a.meetLink ? "تعديل الرابط" : "إضافة رابط"}</button>}
              <button type="button" className="sb-btn danger small" disabled={busy} onClick={() => onCancel(a)}>إلغاء</button>
            </>
          )}
          {onStatus && a.status === "scheduled" && !future && (
            <>
              <button type="button" className="sb-btn ghost small" disabled={busy} onClick={() => onStatus(a, "completed")}>تمت</button>
              <button type="button" className="sb-btn danger small" disabled={busy} onClick={() => onStatus(a, "missed")}>لم تتم</button>
            </>
          )}
        </div>
      </div>
    );
  };
  return (
    <>
      <div className="sb-list">{upcoming.length ? upcoming.map(row) : <div className="sb-empty">لا توجد جلسات قادمة.</div>}</div>
      {past.length > 0 && (
        <details style={{ marginTop: 12 }}>
          <summary style={{ cursor: "pointer", fontSize: 13, color: "#475569", fontWeight: 700 }}>السابقة والملغاة (آخر 30 يومًا)</summary>
          <div className="sb-list" style={{ marginTop: 8 }}>{past.map(row)}</div>
        </details>
      )}
    </>
  );
}
