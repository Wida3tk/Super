"use client";

import { useEffect, useState } from "react";
import type { CheckRow, HourCheck } from "@/lib/hourChecks/checks";
import type { TraineeChecks } from "@/lib/hourChecks/server";
import "@/styles/hour-checks.css";

const QUESTION: Record<HourCheck["kind"], (n: number) => string> = {
  repeat: (n) => (n === 2 ? "جلستان متطابقتان في اليوم نفسه. هل عُقدتا فعلًا؟" : "أكثر من جلسة متطابقة في اليوم نفسه. هل عُقدت كلها فعلًا؟"),
  overlap: () => "أوقات هذه الجلسات متداخلة. هل هي صحيحة؟",
  long: () => "هذه الجلسة أطول من 12 ساعة. هل مدتها صحيحة؟",
};
const ERRORS: Record<string, string> = {
  CHANGED: "تغيّرت هذه الجلسة قبل حفظ ردك. حدّث الصفحة.",
  MONTH_LOCKED: "هذا الشهر مقفل. تواصل مع الإدارة.",
  INVALID_DATA: "راجع التاريخ والوقت، ولا تتجاوز مدة الجلسة 12 ساعة.",
  SAME: "لم تغيّر شيئًا في الجلسة.",
  FORBIDDEN: "هذا المتدرب لم يعد ضمن متدربيك.",
};
const isSupervision = (row: CheckRow) => row.activityType.startsWith("supervision_");
const day = (date: string) => new Intl.DateTimeFormat("ar-u-ca-gregory-nu-latn", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
const hours = (n: number) => (n === 1 ? "ساعة" : n === 2 ? "ساعتان" : `${n} ${n >= 3 && n <= 10 && Number.isInteger(n) ? "ساعات" : "ساعة"}`);
const kind = (row: CheckRow) => isSupervision(row) ? (row.format === "group" ? "إشراف جماعي" : "إشراف فردي") : row.activityType === "direct" ? "ساعات مباشرة" : "ساعات غير مباشرة";

type Send = (body: Record<string, unknown>) => Promise<string>;
type Form = { date: string; startTime: string; endTime: string; duration: string; format: string };

function Row({ row, busy, send }: { row: CheckRow; busy: boolean; send: Send }) {
  const [mode, setMode] = useState<"" | "exclude" | "correct">("");
  const [form, setForm] = useState<Form>({ date: row.date, startTime: row.startTime || "", endTime: row.endTime || "", duration: String(row.duration), format: row.format || "individual" });
  const [error, setError] = useState("");
  const act = async (body: Record<string, unknown>) => setError(await send({ rowId: row.id, ...body }));
  const field = (name: keyof Form) => ({ id: `hc-${name}-${row.id}`, value: form[name], onChange: (e: { target: { value: string } }) => setForm((f) => ({ ...f, [name]: e.target.value })) });
  return (
    <li>
      <div className="hc-row">
        <div className="hc-info">
          <b>{kind(row)}، {hours(row.duration)}</b>
          {row.startTime && row.endTime && <span>من <bdi>{row.startTime}</bdi> إلى <bdi>{row.endTime}</bdi></span>}
          {row.description && <small>{row.description}</small>}
        </div>
        {!mode && <div className="hc-actions">
          {!row.sessionId && <button type="button" disabled={busy} onClick={() => setMode("correct")}>تصحيح</button>}
          <button type="button" disabled={busy} onClick={() => setMode("exclude")}>استبعاد</button>
        </div>}
      </div>
      {mode === "exclude" && <div className="hc-panel">
        <p>لماذا تُستبعد؟ لن تُحسب ساعاتها{row.sessionId && row.format === "group" ? " لكل المتدربين المسجلين فيها" : ""}.{row.sessionId ? " إذا كان الخطأ في التاريخ أو المدة، استبعدها ثم سجّلها من جديد." : ""}</p>
        <div className="hc-actions">
          <button type="button" disabled={busy} onClick={() => act({ action: "exclude", reason: "repeat" })}>مكررة</button>
          <button type="button" disabled={busy} onClick={() => act({ action: "exclude", reason: "not_held" })}>لم تُعقد</button>
          <button type="button" className="hc-plain" onClick={() => setMode("")}>إلغاء</button>
        </div>
      </div>}
      {mode === "correct" && <form className="hc-panel" onSubmit={(e) => { e.preventDefault(); void act({ action: "correct", correction: { ...form, duration: Number(form.duration) } }); }}>
        <div className="hc-fields">
          <label htmlFor={`hc-date-${row.id}`}>التاريخ<input type="date" dir="ltr" required max={new Date().toLocaleDateString("en-CA")} {...field("date")} /></label>
          {isSupervision(row) ? <>
            <label htmlFor={`hc-duration-${row.id}`}>المدة بالساعات<input type="number" dir="ltr" required min="0.25" max="12" step="any" {...field("duration")} /></label>
            <label htmlFor={`hc-format-${row.id}`}>النوع<select {...field("format")}><option value="individual">فردي</option><option value="group">جماعي</option></select></label>
          </> : <>
            <label htmlFor={`hc-startTime-${row.id}`}>من<input type="time" dir="ltr" required {...field("startTime")} /></label>
            <label htmlFor={`hc-endTime-${row.id}`}>إلى<input type="time" dir="ltr" required {...field("endTime")} /></label>
          </>}
        </div>
        <div className="hc-actions">
          <button type="submit" className="hc-main" disabled={busy}>حفظ التصحيح</button>
          <button type="button" className="hc-plain" onClick={() => setMode("")}>إلغاء</button>
        </div>
      </form>}
      {error && <p role="alert" className="hc-error">{error}</p>}
    </li>
  );
}

function Check({ check, busy, send }: { check: HourCheck; busy: boolean; send: Send }) {
  const [error, setError] = useState("");
  return (
    <article className="hc-check">
      <h4>{day(check.date)}</h4>
      <p>{QUESTION[check.kind](check.rows.length)}</p>
      <ul>{check.rows.map((row) => <Row key={row.id} row={row} busy={busy} send={send} />)}</ul>
      <button type="button" className="hc-main" disabled={busy} onClick={async () => setError(await send({ action: "confirm" }))}>{check.rows.length > 1 ? "كلها صحيحة" : "صحيحة"}</button>
      {error && <p role="alert" className="hc-error">{error}</p>}
    </article>
  );
}

/** Doubtful sessions of the supervisor's current trainees; each answer counts at once. */
export default function HourChecks({ onCount }: { onCount?: (count: number) => void }) {
  const [trainees, setTrainees] = useState<TraineeChecks[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [failed, setFailed] = useState(false);
  const total = trainees.reduce((sum, item) => sum + item.checks.length, 0);
  useEffect(() => {
    fetch("/api/supervisor/hour-checks", { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => setTrainees(d.trainees)).catch(() => setFailed(true));
  }, []);
  useEffect(() => { onCount?.(total); }, [total, onCount]);

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setNote("");
    try {
      const response = await fetch("/api/supervisor/hour-checks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return ERRORS[data.error] || "تعذّر الحفظ، حاول مرة أخرى.";
      setTrainees(data.trainees);
      setNote("حُفظ ردك.");
      return "";
    } catch {
      return "تعذّر الاتصال، حاول مرة أخرى.";
    } finally {
      setBusy(false);
    }
  }

  if (failed) return <p className="hc-error" role="alert">تعذّر تحميل الجلسات التي تحتاج تأكيدك. حدّث الصفحة.</p>;
  if (!total && !note) return null;
  return (
    <section className="sk-card hc" id="hour-checks" aria-labelledby="hc-title">
      <header className="sk-card-head">
        <div>
          <h2 id="hc-title">جلسات تحتاج تأكيدك {total > 0 && <span className="sk-chip warning">{total}</span>}</h2>
          <p>{total ? "أكّد الجلسة أو صحّحها أو استبعدها، ويتحدث مجموع المتدرب مباشرة." : "راجعت كل الجلسات."}</p>
        </div>
        <span role="status" className="hc-note">{note}</span>
      </header>
      {trainees.map((item) => (
        <details key={item.traineeId} className="hc-trainee" open={trainees.length === 1 || undefined}>
          <summary>{item.traineeName}<span className="sk-chip">{item.checks.length}</span></summary>
          {item.checks.map((check) => <Check key={check.key} check={check} busy={busy} send={(body) => send({ traineeId: item.traineeId, key: check.key, ...body })} />)}
        </details>
      ))}
    </section>
  );
}
