"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { arabicDate, arabicTime, DEFAULT_TIME, pendingCertificates, type IssuedCertificate, type Meeting } from "@/lib/meetings/model";
import MeetingCertificates from "./MeetingCertificates";
import "@/styles/meetings.css";

type Sup = { id: string; name: string; certificateName: string };
type Data = { meetings: (Meeting & { calendarError?: string | null; reminderSentAt?: string })[]; supervisors: Sup[]; certificates: Record<string, Record<string, IssuedCertificate>>; today: string; now: string };

const started = (m: Pick<Meeting, "date" | "time">) => new Date(`${m.date}T${m.time}:00+03:00`).getTime() <= Date.now();

/** Admin: schedule monthly meetings, send the reminder, record attendance (during or after) and send certificates separately. */
export default function MeetingsAdmin() {
  const [data, setData] = useState<Data | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState<{ id?: string; title: string; date: string; time: string } | null>(null);
  const [open, setOpen] = useState<string>("");
  const [certs, setCerts] = useState<string>("");
  const [marks, setMarks] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/meetings", { cache: "no-store" });
    if (res.ok) setData(await res.json()); else setMsg({ ok: false, text: "تعذّر التحميل." });
  }, []);
  useEffect(() => { void load(); }, [load]);

  const post = async (body: Record<string, unknown>, label: string) => {
    setBusy(label); setMsg(null);
    const res = await fetch("/api/admin/meetings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const out = await res.json().catch(() => ({}));
    setBusy("");
    setMsg({ ok: res.ok && !out.warning, text: out.warning || out.message || (res.ok ? "تم." : "تعذّر تنفيذ الإجراء.") });
    if (res.ok) await load();
    return res.ok;
  };

  const { upcoming, past } = useMemo(() => {
    const list = (data?.meetings || []).filter((m) => m.status === "scheduled");
    const end = (m: Meeting) => new Date(`${m.date}T${m.time}:00+03:00`).getTime() + 3600000;
    return {
      upcoming: list.filter((m) => end(m) > Date.now()).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)),
      past: list.filter((m) => end(m) <= Date.now()),
    };
  }, [data]);

  const openAttendance = (m: Meeting) => { setCerts(""); setOpen(open === m.id ? "" : m.id); setMarks(new Set(m.attendees)); setQuery(""); };
  if (!data) return <p className="mt-empty">جارٍ التحميل…</p>;
  const names = new Map(data.supervisors.map((s) => [s.id, s.name]));
  const certificateNames = new Map(data.supervisors.map((s) => [s.id, s.certificateName]));

  const row = (m: Data["meetings"][number]) => {
    const isStarted = started(m);
    const pending = pendingCertificates(m, certificateNames, data.certificates[m.id] || {}).length;
    const due = m.attendees.filter((id) => names.has(id)).length;
    const shown = data.supervisors.filter((s) => !query || s.name.includes(query.trim()));
    return (
      <li key={m.id} className="mt-admin-row">
        <div className="mt-date is-small"><b>{Number(m.date.slice(8))}</b><span>{arabicDate(m.date).split("، ")[1]?.split(" ")[1]}</span></div>
        <div className="mt-admin-main">
          <strong>{m.title}</strong>
          <small>{arabicDate(m.date)} · {arabicTime(m.time)}</small>
          <div className="mt-chips">
            {m.meetLink ? <a href={m.meetLink} target="_blank" rel="noreferrer" className="mt-chip is-ok">رابط Meet</a> : <span className="mt-chip is-bad">{m.calendarError || "بدون رابط"}</span>}
            {m.reminderSentFor === m.date ? <span className="mt-chip is-ok">أُرسل التذكير</span> : !isStarted && <span className="mt-chip">التذكير قبلها بيوم</span>}
            {m.attendanceSavedAt && <span className="mt-chip is-ok">الحضور {m.attendees.length}</span>}
            {m.attendanceSavedAt && due > 0 && <span className={`mt-chip ${pending ? "" : "is-ok"}`}>{pending ? `${pending} شهادات لم تُرسل` : `أُرسلت الشهادات ${due}`}</span>}
          </div>
        </div>
        <div className="mt-actions">
          {!m.meetLink && <button type="button" disabled={!!busy} onClick={() => void post({ action: "retry_link", id: m.id }, `link-${m.id}`)}>إنشاء الرابط</button>}
          {!isStarted && <button type="button" disabled={!!busy} onClick={() => { if (confirm(`إرسال تذكير «${m.title}» الآن لكل المشرفين؟`)) void post({ action: "remind", id: m.id }, `remind-${m.id}`); }}>{busy === `remind-${m.id}` ? "جارٍ الإرسال…" : "إرسال التذكير الآن"}</button>}
          {!m.attendanceSavedAt && <button type="button" disabled={!!busy} onClick={() => setEditing({ id: m.id, title: m.title, date: m.date, time: m.time })}>تعديل أو تأجيل</button>}
          {isStarted && <button type="button" className="is-primary" disabled={!!busy} onClick={() => openAttendance(m)}>{open === m.id ? "إغلاق الحضور" : m.attendanceSavedAt ? "تعديل الحضور" : "تسجيل الحضور"}</button>}
          {m.attendanceSavedAt && due > 0 && <button type="button" disabled={!!busy} onClick={() => { setOpen(""); setCerts(certs === m.id ? "" : m.id); }}>{certs === m.id ? "إغلاق الشهادات" : "الشهادات"}</button>}
          {!isStarted && <button type="button" className="is-danger" disabled={!!busy} onClick={() => { if (confirm("إلغاء هذا اللقاء؟ يُحذف من تقويم المدعوين.")) void post({ action: "cancel", id: m.id }, `cancel-${m.id}`); }}>إلغاء</button>}
        </div>
        {certs === m.id && <MeetingCertificates meeting={m} people={data.supervisors.filter((s) => m.attendees.includes(s.id))} pending={pending} busy={busy} post={post} />}
        {open === m.id && (
          <div className="mt-attend">
            <div className="mt-attend-head">
              <input type="search" placeholder="بحث باسم المشرف" value={query} onChange={(e) => setQuery(e.target.value)} />
              <button type="button" onClick={() => setMarks(new Set(data.supervisors.map((s) => s.id)))}>تحديد الكل</button>
              <button type="button" onClick={() => setMarks(new Set())}>إلغاء التحديد</button>
              <span>{marks.size} حاضر</span>
            </div>
            <div className="mt-attend-grid">
              {shown.map((s) => (
                <label key={s.id} className={marks.has(s.id) ? "is-on" : ""}>
                  <input type="checkbox" checked={marks.has(s.id)} onChange={() => setMarks((old) => { const next = new Set(old); if (next.has(s.id)) next.delete(s.id); else next.add(s.id); return next; })} />{s.name}
                </label>
              ))}
              {m.attendees.filter((id) => !names.has(id)).map((id) => <label key={id} className="is-on"><input type="checkbox" checked={marks.has(id)} onChange={() => setMarks((old) => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next; })} />مشرف سابق</label>)}
            </div>
            <p className="mt-muted">الحفظ يسجّل الحضور فقط ولا يرسل شيئًا للمشرفين، ويمكنك الحفظ أكثر من مرة أثناء اللقاء كلما دخل أحد. ترسل الشهادات بعد اللقاء من زر «الشهادات».</p>
            <button type="button" className="is-primary" disabled={!!busy} onClick={() => void post({ action: "attendance", id: m.id, supervisorIds: [...marks] }, `att-${m.id}`)}>
              {busy === `att-${m.id}` ? "جارٍ الحفظ…" : "حفظ الحضور"}
            </button>
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="mt" dir="rtl">
      <div className="mt-head">
        <p>اللقاء الشهري للمشرفين: أول أربعاء من كل شهر الساعة 8 مساءً، ويُضاف تلقائيًا مع رابط Meet ودعوة في تقويم كل المشرفين عدا المنسحبين. يصل التذكير قبله بيوم.</p>
        <button type="button" className="is-primary" onClick={() => setEditing({ title: "", date: data.today, time: DEFAULT_TIME })}>لقاء جديد</button>
      </div>
      {msg && <p className={`mt-note ${msg.ok ? "is-ok" : "is-bad"}`} role="status">{msg.text}</p>}

      {editing && (
        <form className="mt-card mt-form" onSubmit={(e) => { e.preventDefault(); void post({ action: editing.id ? "update" : "create", ...editing }, "save").then((ok) => ok && setEditing(null)); }}>
          <h3>{editing.id ? "تعديل اللقاء أو تأجيله" : "لقاء جديد"}</h3>
          <label>عنوان اللقاء<input required maxLength={160} value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} placeholder="عنوان اللقاء" /></label>
          <label>التاريخ<input required type="date" min={data.today} value={editing.date} onChange={(e) => setEditing({ ...editing, date: e.target.value })} /></label>
          <label>الوقت<input required type="time" value={editing.time} onChange={(e) => setEditing({ ...editing, time: e.target.value })} /></label>
          <div className="mt-actions"><button type="submit" className="is-primary" disabled={!!busy}>{busy === "save" ? "جارٍ الحفظ…" : "حفظ"}</button><button type="button" onClick={() => setEditing(null)}>إلغاء</button></div>
          {editing.id && <p className="mt-muted">تغيير الموعد يحدّث دعوة التقويم، ويُعاد إرسال التذكير قبل الموعد الجديد بيوم.</p>}
        </form>
      )}

      <section className="mt-card"><h3>القادمة</h3>{upcoming.length ? <ul className="mt-list">{upcoming.map(row)}</ul> : <p className="mt-muted">لا لقاءات قادمة.</p>}</section>
      <section className="mt-card"><h3>السابقة</h3>{past.length ? <ul className="mt-list">{past.map(row)}</ul> : <p className="mt-muted">لا لقاءات سابقة بعد.</p>}</section>
    </div>
  );
}
