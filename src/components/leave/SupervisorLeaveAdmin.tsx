"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { arabicDay, riyadhToday } from "@/lib/trainee/leave";
import { bookedText, leaveError, leavePeriod, REQUEST_STATUS, type SupervisorLeaveRequest } from "@/lib/supervisor/leave";
import "@/styles/meetings.css";
import "@/styles/leave.css";

type Row = SupervisorLeaveRequest & { trainees?: number; booked?: { sessions: number; interviews: number } };

function Decide({ row, busy, act }: { row: Row; busy: boolean; act: (body: Record<string, string>) => void }) {
  const [adminNote, setAdminNote] = useState("");
  const [traineeNote, setTraineeNote] = useState("");
  return (
    <div className="lv-decide">
      <label>ملاحظة للمشرف<textarea maxLength={500} value={adminNote} onChange={(e) => setAdminNote(e.target.value)} /></label>
      <label>رسالة للمتدربين عن التغطية، تصلهم عند الاعتماد<textarea maxLength={500} value={traineeNote} onChange={(e) => setTraineeNote(e.target.value)} placeholder="مثال: للاستفسار خلال الإجازة تواصل مع المرشد الأكاديمي" /></label>
      <p className="lv-hint">عند الاعتماد يتوقف الحجز على المشرف في هذه الأيام، ويصل بريد له ولمتدربيه النشطين، وعددهم {row.trainees || 0}. عند الرفض يصل البريد للمشرف وحده.</p>
      <div className="mt-actions">
        <button type="button" className="is-primary" disabled={busy} onClick={() => act({ id: row.id, action: "approved", adminNote, traineeNote })}>اعتماد الإجازة</button>
        <button type="button" className="is-danger" disabled={busy} onClick={() => act({ id: row.id, action: "rejected", adminNote })}>رفض</button>
      </div>
    </div>
  );
}

export default function SupervisorLeaveAdmin() {
  const router = useRouter();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(() => fetch("/api/admin/supervisor-leave", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : Promise.reject())).then((d) => { setRows(d.requests); setFailed(false); }).catch(() => setFailed(true)), []);
  useEffect(() => { void load(); }, [load]);

  async function act(body: Record<string, string>) {
    setBusy(true);
    setNote(null);
    try {
      const r = await fetch("/api/admin/supervisor-leave", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      setNote({ ok: r.ok, text: !r.ok ? leaveError(d.error) : body.action === "approved" ? `اعتُمدت الإجازة، وأُرسل الإشعار للمشرف و${d.trainees} من متدربيه.` : body.action === "rejected" ? "رُفض الطلب، وأُرسل القرار للمشرف." : "انتهت الإجازة وعاد الحجز على المشرف." });
      await load();
      if (r.ok) router.refresh();
    } catch {
      setNote({ ok: false, text: leaveError() });
    }
    setBusy(false);
  }

  if (!rows) return <p className="mt-empty">{failed ? "تعذّر تحميل الطلبات. حدّث الصفحة." : "جارٍ التحميل…"}</p>;
  const today = riyadhToday();
  const pending = rows.filter((r) => r.status === "pending");
  const open = rows.filter((r) => r.status === "approved" && !r.endedAt && r.until > today).sort((a, b) => a.from.localeCompare(b.from));
  const past = rows.filter((r) => !pending.includes(r) && !open.includes(r));
  const body = (r: Row) => (
    <>
      <strong>{r.supervisorName}</strong>
      <small>{leavePeriod(r.from, r.until)}. العودة {arabicDay(r.until)}</small>
      <p className="lv-line">{r.reason}</p>
      {r.coverage && <p className="lv-line"><b>التغطية:</b> {r.coverage}</p>}
      {r.adminNote && <p className="lv-line"><b>ملاحظتك:</b> {r.adminNote}</p>}
    </>
  );
  return (
    <div className="mt lv" dir="rtl">
      {note && <p className={`mt-note ${note.ok ? "is-ok" : "is-bad"}`} role="status">{note.text}</p>}
      <section className="mt-card">
        <h3>بانتظار القرار <span className="mt-count">{pending.length}</span></h3>
        {!pending.length ? <p className="mt-empty">لا توجد طلبات جديدة.</p> : <ul className="mt-list">{pending.map((r) => (
          <li key={r.id}>
            <div className="mt-admin-main">
              {body(r)}
              {r.shortNotice && <p className="lv-warn">قُدّم الطلب قبل أقل من أسبوع من بدايته.</p>}
              {r.booked && r.booked.sessions + r.booked.interviews > 0 && <p className="lv-warn">محجوز عليه خلالها: {bookedText(r.booked)}. الاعتماد ما يلغيها.</p>}
              <Decide row={r} busy={busy} act={(b) => void act(b)} />
            </div>
          </li>
        ))}</ul>}
      </section>
      {open.length > 0 && <section className="mt-card">
        <h3>إجازات قائمة وقادمة <span className="mt-count">{open.length}</span></h3>
        <ul className="mt-list">{open.map((r) => (
          <li key={r.id}>
            <div className="mt-admin-main">{body(r)}</div>
            <span className="mt-state is-approved">{r.from <= today ? "في إجازة الآن" : "قادمة"}</span>
            <button type="button" className="is-danger" disabled={busy} onClick={() => { if (window.confirm(`إنهاء إجازة ${r.supervisorName}؟ يعود الحجز عليه الآن.`)) void act({ id: r.id, action: "end" }); }}>{r.from <= today ? "إنهاء الإجازة" : "إلغاء الإجازة"}</button>
          </li>
        ))}</ul>
      </section>}
      {past.length > 0 && <section className="mt-card">
        <h3>السجل</h3>
        <ul className="mt-list">{past.map((r) => (
          <li key={r.id}><div className="mt-admin-main">{body(r)}</div><span className={`mt-state is-${r.status === "approved" ? "ended" : r.status}`}>{r.status === "approved" ? "انتهت" : REQUEST_STATUS[r.status]}</span></li>
        ))}</ul>
      </section>}
    </div>
  );
}
