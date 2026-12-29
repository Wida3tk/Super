"use client";

import { useState } from "react";
import { NAME_MAX, TITLE_MAX, type Meeting } from "@/lib/meetings/model";

const clean = (v: string) => v.replace(/\s+/g, " ").trim();
type Person = { id: string; name: string; certificateName: string };

/** The English details printed on a meeting's certificates, a preview of each, then sending them. Mounted per meeting. */
export default function MeetingCertificates({ meeting, people, pending, busy, post }: {
  meeting: Meeting; people: Person[]; pending: number; busy: string; post: (body: Record<string, unknown>, label: string) => Promise<boolean>;
}) {
  const [title, setTitle] = useState(meeting.certificateTitle || "");
  const [presenterId, setPresenterId] = useState(people.some((p) => p.id === meeting.presenterId) ? meeting.presenterId! : "");
  const [names, setNames] = useState<Record<string, string>>(() => Object.fromEntries(people.map((p) => [p.id, p.certificateName])));

  const changed = title !== (meeting.certificateTitle || "") || presenterId !== (meeting.presenterId || "") || people.some((p) => names[p.id] !== p.certificateName);
  const complete = !!title.trim() && people.every((p) => names[p.id]?.trim());

  return (
    <form className="mt-attend mt-cert" onSubmit={(e) => {
      e.preventDefault();
      const cleanTitle = clean(title), cleanNames = Object.fromEntries(people.map((p) => [p.id, clean(names[p.id] || "")]));
      setTitle(cleanTitle); setNames(cleanNames);
      void post({ action: "certificate_details", id: meeting.id, title: cleanTitle, presenterId, names: cleanNames }, `details-${meeting.id}`);
    }}>
      <div className="mt-cert-head">
        <label>عنوان اللقاء بالإنجليزي كما يظهر في الشهادة<input dir="ltr" lang="en" required maxLength={TITLE_MAX} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Supervision in High-Pressure Environments" /></label>
        <label>مقدّم اللقاء<select value={presenterId} onChange={(e) => setPresenterId(e.target.value)}><option value="">بدون شهادة تقديم</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      </div>
      <ul className="mt-cert-list">
        {people.map((p) => (
          <li key={p.id}>
            <label htmlFor={`cert-${meeting.id}-${p.id}`}>{p.name}{presenterId === p.id && <span className="mt-chip is-ok">المقدّم</span>}</label>
            <input id={`cert-${meeting.id}-${p.id}`} dir="ltr" lang="en" required maxLength={NAME_MAX} value={names[p.id] || ""} onChange={(e) => setNames({ ...names, [p.id]: e.target.value })} placeholder="الاسم بالإنجليزي" />
            {!changed && complete ? <a className="mt-dl" href={`/api/meetings/certificate?meeting=${encodeURIComponent(meeting.id)}&supervisor=${encodeURIComponent(p.id)}`} target="_blank" rel="noreferrer">معاينة</a> : <span className="mt-dl is-off">معاينة</span>}
          </li>
        ))}
      </ul>
      <p className="mt-muted">الأسماء تُحفظ للقاءات القادمة. احفظ أولًا، ثم عاين الشهادة قبل إرسالها. من يقدّم اللقاء تصله شهادة تقديم بدل شهادة الحضور.</p>
      <div className="mt-actions">
        <button type="submit" className={changed ? "is-primary" : ""} disabled={!!busy || !changed || !complete}>{busy === `details-${meeting.id}` ? "جارٍ الحفظ…" : "حفظ البيانات"}</button>
        <button type="button" className={changed ? "" : "is-primary"} disabled={!!busy || changed || !complete || !pending}
          onClick={() => { if (confirm(`إرسال ${pending} شهادات بالبريد الآن؟`)) void post({ action: "certificates", id: meeting.id }, `cert-${meeting.id}`); }}>
          {busy === `cert-${meeting.id}` ? "جارٍ الإرسال…" : pending ? `إرسال الشهادات · ${pending}` : "أُرسلت كل الشهادات"}
        </button>
      </div>
    </form>
  );
}
