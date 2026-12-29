"use client";

import { useEffect, useState } from "react";
import { arabicDate, arabicTime, CERTIFICATE_HOURS, MONTHS_AR } from "@/lib/meetings/model";
import "@/styles/meetings.css";

type Row = { id: string; title: string; date: string; time: string; meetLink: string; attended: boolean; attendanceSaved: boolean };
type Cert = { id: string; title: string; date: string; number: string; hours: number; presenter: boolean; ready: boolean };

const startOf = (m: Row) => new Date(`${m.date}T${m.time}:00+03:00`).getTime();

/** The supervisor's monthly meetings: the next one with its Meet link, the year's calendar and attendance certificates. */
export default function SupervisorMeetings() {
  const [data, setData] = useState<{ meetings: Row[]; certificates: Cert[] } | null>(null);
  const [error, setError] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let active = true;
    fetch("/api/supervisor/meetings", { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject())).then((d) => active && setData(d)).catch(() => active && setError(true));
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => { active = false; clearInterval(timer); };
  }, []);

  if (error) return <p className="mt-empty">تعذّر تحميل اللقاءات.</p>;
  if (!data) return <p className="mt-empty">جارٍ التحميل…</p>;
  const upcoming = data.meetings.filter((m) => startOf(m) + 60 * 60000 > now).sort((a, b) => startOf(a) - startOf(b));
  const past = data.meetings.filter((m) => startOf(m) + 60 * 60000 <= now);
  const next = upcoming[0];
  const live = next && startOf(next) - 15 * 60000 <= now;

  return (
    <div className="mt" dir="rtl">
      {next ? (
        <section className="mt-next" aria-labelledby="mt-next">
          <div className="mt-date" aria-hidden="true"><b>{Number(next.date.slice(8))}</b><span>{MONTHS_AR[Number(next.date.slice(5, 7)) - 1]}</span></div>
          <div className="mt-next-body">
            <small>{live ? "اللقاء الآن" : "اللقاء القادم"}</small>
            <h2 id="mt-next">{next.title}</h2>
            <p>{arabicDate(next.date)} · {arabicTime(next.time)} بتوقيت الرياض</p>
            <p className="mt-hint">يصلك تذكير بالبريد قبل اللقاء بيوم، وشهادة حضور بنصف ساعة تدريبية بعد تسجيل حضورك.</p>
          </div>
          {next.meetLink ? <a className={`mt-join ${live ? "is-live" : ""}`} href={next.meetLink} target="_blank" rel="noreferrer">دخول اللقاء</a> : <span className="mt-join is-off">الرابط قريبًا</span>}
        </section>
      ) : <p className="mt-empty">لا يوجد لقاء قادم مجدول حاليًا.</p>}

      {upcoming.length > 1 && (
        <section className="mt-card" aria-labelledby="mt-cal">
          <h3 id="mt-cal">اللقاءات القادمة</h3>
          <ul className="mt-list">{upcoming.slice(1).map((m) => (
            <li key={m.id}><div className="mt-date is-small"><b>{Number(m.date.slice(8))}</b><span>{MONTHS_AR[Number(m.date.slice(5, 7)) - 1]}</span></div><div><strong>{m.title}</strong><small>{arabicDate(m.date)} · {arabicTime(m.time)}</small></div></li>
          ))}</ul>
        </section>
      )}

      <section className="mt-card" aria-labelledby="mt-certs">
        <h3 id="mt-certs">شهاداتي <span className="mt-count">{data.certificates.length}</span></h3>
        {data.certificates.length ? <ul className="mt-list">{data.certificates.map((c) => (
          <li key={c.id}>
            <span className="mt-badge" aria-hidden="true">🎓</span>
            <div><strong>{c.title}</strong><small>{c.presenter ? "شهادة تقديم" : "شهادة حضور"} · {arabicDate(c.date)} · {c.hours === CERTIFICATE_HOURS ? "نصف ساعة" : `${c.hours} ساعة`} · <span dir="ltr">{c.number}</span></small></div>
            {c.ready ? <a className="mt-dl" href={`/api/meetings/certificate?id=${encodeURIComponent(c.id)}`}>تنزيل الشهادة</a> : <span className="mt-state">تصلك قريبًا بالقالب المعتمد</span>}
          </li>
        ))}</ul> : <p className="mt-muted">تظهر هنا شهاداتك بعد تسجيل حضورك في اللقاءات.</p>}
      </section>

      {past.length > 0 && (
        <section className="mt-card" aria-labelledby="mt-past">
          <h3 id="mt-past">اللقاءات السابقة</h3>
          <ul className="mt-list">{past.map((m) => (
            <li key={m.id}><div className="mt-date is-small is-past"><b>{Number(m.date.slice(8))}</b><span>{MONTHS_AR[Number(m.date.slice(5, 7)) - 1]}</span></div>
              <div><strong>{m.title}</strong><small>{arabicDate(m.date)}</small></div>
              <span className={`mt-state ${m.attended ? "is-yes" : ""}`}>{m.attended ? "حضرت" : m.attendanceSaved ? "لم يُسجَّل حضور" : "بانتظار تسجيل الحضور"}</span></li>
          ))}</ul>
        </section>
      )}
    </div>
  );
}
