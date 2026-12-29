"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { AgentReview, AgentState } from "@/lib/hoursAgent/run";
import type { AnswerView } from "@/lib/hourChecks/server";
import "@/styles/satisfaction.css";
import "@/styles/hours-agent.css";

type Report = {
  state: AgentState; review: (AgentReview & { source: string })[]; openGaps: number;
  problems: { id: string; name: string; kind: string; problem: string }[]; trainees: { id: string; name: string }[];
  lockErrors: { name: string; error: string }[];
  canLock: number;
  answers: AnswerView[];
};
const KIND: Record<AgentReview["kind"], string> = {
  repeat: "جلسة مكررة", long: "أطول من 12 ساعة", mismatch: "المدة لا تطابق الوقت", overlap: "تداخل في الأوقات", locked: "شهر مقفل",
  changed: "تغيّرت في الملف", same_day: "جلستان في يوم واحد", older: "فرق في أشهر سابقة", undated: "بلا تاريخ واضح", future: "تاريخ قادم", other_supervisor: "مشرف آخر", untyped: "بلا نوع نشاط",
};
const ANSWER: Record<AnswerView["action"], string> = { confirm: "أكّدها", correct: "صحّحها", exclude: "استبعدها" };
const when = (iso?: string) => iso ? new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh" }).format(new Date(iso)) : "لم يعمل بعد";

function LinkFile({ file, trainees, busy, act }: { file: Report["problems"][number]; trainees: Report["trainees"]; busy: boolean; act: (body: Record<string, string>) => void }) {
  const [traineeId, setTraineeId] = useState("");
  return (
    <li>
      <b>{file.name}</b><br />{file.problem}
      <div className="ha-actions">
        {file.kind === "tracker" && <>
          <select aria-label={`المتدرب صاحب ${file.name}`} value={traineeId} onChange={(e) => setTraineeId(e.target.value)}>
            <option value="">اختر المتدرب</option>
            {trainees.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <button type="button" disabled={busy || !traineeId} onClick={() => act({ action: "link", id: file.id, traineeId })}>ربط الملف</button>
        </>}
        <button type="button" disabled={busy} onClick={() => act({ action: "ignore", id: file.id })}>تجاهل الملف</button>
      </div>
    </li>
  );
}

export default function HoursAgentAdmin({ locale }: { locale: string }) {
  const [report, setReport] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const load = useCallback(() => fetch("/api/admin/hours-agent", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : Promise.reject())).then((d) => { setReport(d); setFailed(false); }).catch(() => setFailed(true)), []);
  useEffect(() => { void load(); }, [load]);

  const post = async (body: Record<string, string>) => {
    const r = await fetch("/api/admin/hours-agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error();
    return r.json();
  };
  async function run() {
    setBusy(true);
    try {
      // Each call reads as many files as fit in a minute; continue until none is left.
      for (let i = 0; i < 12; i += 1) {
        const d = await post({ action: "run" });
        if (d.busy) { setNote("الوكيل يعمل الآن، انتظر دقيقة ثم حدّث الصفحة."); break; }
        await load();
        if (d.error) { setNote("توقف الفحص، والسبب ظاهر في الأعلى."); break; }
        if (!d.remaining) { setNote("اكتمل فحص الملفات."); break; }
        setNote(`جارٍ الفحص، بقي ${d.remaining} ملف…`);
      }
    } catch { setNote("تعذّر تشغيل الوكيل. حاول مرة أخرى."); }
    setBusy(false);
  }
  async function act(body: Record<string, string>) {
    setBusy(true);
    setNote("");
    try {
      await post(body);
      if (body.action === "link") setNote("رُبط الملف، وسيُقرأ في الفحص القادم.");
      await load();
    } catch { setNote("لم يُحفظ التغيير. حاول مرة أخرى."); }
    setBusy(false);
  }

  async function undo(id: string) {
    setBusy(true);
    setNote("");
    try {
      const r = await fetch("/api/admin/hours-agent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "undo", id }) });
      const { error } = await r.json().catch(() => ({ error: "" }));
      setNote(r.ok ? "أُلغي رد المشرف وعادت القيم السابقة." : error === "MONTH_LOCKED" ? "الشهر مقفل، افتحه أولًا ثم تراجع." : error === "CHANGED" ? "عُدّلت الجلسة بعد هذا الرد، فلا يمكن التراجع عنه من هنا." : "تعذّر التراجع، حاول مرة أخرى.");
      await load();
    } catch { setNote("تعذّر الاتصال، حاول مرة أخرى."); }
    setBusy(false);
  }
  async function toggleLock(on: boolean) {
    setBusy(true);
    setNote("");
    try {
      await post({ action: on ? "lock" : "unlock" });
      await load();
      setNote(on ? "فُعّل القفل. اضغط افحص الآن ليتأكد الوكيل من الملفات." : "أُلغي القفل المجدول.");
    } catch { setNote("تعذّر الحفظ، حاول مرة أخرى."); }
    setBusy(false);
  }

  const groups = useMemo(() => {
    const map = new Map<string, { id: string; name: string; items: Report["review"] }>();
    for (const item of report?.review || []) {
      const group = map.get(item.traineeId) || { id: item.traineeId, name: item.traineeName, items: [] };
      group.items.push(item);
      map.set(item.traineeId, group);
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "ar"));
  }, [report]);

  if (!report) return <p className="satr-empty">{failed ? "تعذّر تحميل الصفحة. حدّثها." : "جارٍ التحميل…"}</p>;
  const { state } = report;
  return (
    <div className="satr ha">
      <section>
        <p className="ha-intro">يقارن الوكيل ملفات الساعات في Drive بالنظام كل يوم، ويضيف الجلسات الناقصة الواضحة فقط. لا يحذف ساعات ولا يُنقصها، وما لا يتأكد منه يظهر هنا للمراجعة.</p>
        {state.stopped && <p className="ha-intro"><b>أنهى الوكيل عمله وتوقف. الساعات تُسجَّل على المنصة فقط.</b></p>}
        <div className="ha-actions">
          {!state.stopped && <button type="button" className="sat-send" disabled={busy} onClick={run}>{busy ? "جارٍ العمل…" : "افحص الآن"}</button>}
          <span role="status">{note}</span>
        </div>
        {state.error && <p className="sat-error">توقف آخر فحص: <span dir="ltr">{state.error}</span></p>}
        {!!state.failed?.length && <p className="sat-error">ملفات تعذّرت قراءتها وستُعاد: {state.failed.join("، ")}</p>}
      </section>
      <div className="satr-stats">
        <div>آخر فحص<b className="ha-when">{when(state.finishedAt)}</b></div>
        <div>ملفات متابَعة<b>{state.listed || 0}</b>{state.remaining ? `بقي ${state.remaining} للفحص القادم` : ""}</div>
        <div>للمراجعة<b>{report.review.length}</b></div>
        <div>جلسات تنتظر تاريخًا من المشرفين<b>{report.openGaps}</b></div>
      </div>
      {!state.stopped && <section>
        <h2>قفل ملفات الإكسل</h2>
        <p className="ha-intro">من 1 يناير تصبح ملفات المتدربين والمشرفين للمشاهدة فقط. تُقفل المنصة كل ملف باسم الحساب المالك له، ثم يقرؤه الوكيل مرة أخيرة. ملفات من لم يفعّل حسابه تُقفل في 8 يناير، ثم يتوقف الوكيل.</p>
        {state.locked !== undefined && <p className="ha-intro">أُقفل {state.locked} ملف، وبقي {state.toLock || 0}.</p>}
        <div className="ha-actions ha-lock">
          <b>{state.lockOn ? "القفل مجدول" : "القفل غير مفعّل"}</b>
          <button type="button" disabled={busy} onClick={() => toggleLock(!state.lockOn)}>{state.lockOn ? "إلغاء القفل المجدول" : "فعّل القفل في 1 يناير"}</button>
        </div>
        {state.lockOn && report.canLock > 0 && <p className="ha-intro">{report.canLock} ملف جاهز للقفل التلقائي.</p>}
        {report.lockErrors.length > 0 && <ul>
          {report.lockErrors.map((f, i) => <li key={i}>{f.name}<br /><small>{f.error}</small></li>)}
        </ul>}
      </section>}
      {report.problems.length > 0 && <section>
        <h2>ملفات تحتاج ربطًا</h2>
        <ul>{report.problems.map((file) => <LinkFile key={file.id} file={file} trainees={report.trainees} busy={busy} act={act} />)}</ul>
      </section>}
      <section>
        <h2>للمراجعة</h2>
        {groups.length === 0 ? <p className="satr-empty">لا توجد حالات تنتظر المراجعة.</p> : groups.map((group) => (
          <details key={group.id} className="ha-group">
            <summary>{group.name}<small>{group.items.length}</small></summary>
            <Link href={`/${locale}/admin/trainees/${group.id}`}>افتح ملف المتدرب</Link>
            <ul>{group.items.map((item) => (
              <li key={item.key}>
                <div><b>{KIND[item.kind]}</b> {item.date && <span dir="ltr">{item.date}</span>}{item.hours > 0 && <> · {item.hours} ساعة</>}<br />{item.detail.replace(/-/g, "\u2011")}<br /><small>المصدر: {item.source}</small></div>
                <button type="button" disabled={busy} onClick={() => act({ action: "dismiss", id: item.key })}>تمت المراجعة</button>
              </li>
            ))}</ul>
          </details>
        ))}
      </section>
      <section>
        <h2>ردود المشرفين</h2>
        <p className="ha-intro">يُعتمد رد المشرف مباشرة. التراجع يعيد القيم السابقة ويفتح السؤال للمشرف من جديد.</p>
        {report.answers.length === 0 ? <p className="satr-empty">لم يرد أحد بعد.</p> : <div className="ha-group"><ul>{report.answers.map((answer) => (
          <li key={answer.id}>
            <div><b>{answer.traineeName}</b> · {ANSWER[answer.action]} {answer.supervisorName}<br />{answer.summary.replace(/-/g, "\u2011")}{answer.note && <><br />{answer.note.replace(/-/g, "\u2011")}</>}<br /><small>{when(answer.createdAt)}</small></div>
            <button type="button" disabled={busy} onClick={() => undo(answer.id)}>تراجع</button>
          </li>
        ))}</ul></div>}
      </section>
      <section>
        <h2>آخر الإضافات</h2>
        {!state.recent?.length ? <p className="satr-empty">لم يضف الوكيل ساعات بعد.</p> : (
          <div className="satr-table"><table>
            <thead><tr><th>المتدرب</th><th>الوقت</th><th>النوع</th><th>الجلسات</th><th>الساعات</th></tr></thead>
            <tbody>{state.recent.map((row, i) => <tr key={i}><td><b>{row.traineeName}</b></td><td>{when(row.at)}</td><td>{row.kind === "work" ? "ميداني" : "إشراف"}</td><td>{row.sessions}</td><td>{row.hours}</td></tr>)}</tbody>
          </table></div>
        )}
      </section>
    </div>
  );
}
