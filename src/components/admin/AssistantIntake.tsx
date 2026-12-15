"use client";
import { useCallback, useEffect, useState } from "react";
import { assistantFetch } from "@/lib/auth/assistantClient";

type Supervisor = { id: string; name: string };
type Row = { id: string; name: string; email: string; orderRef: string; status: string; step: string; open: boolean; supervisorName: string; createdAt: string; updatedAt: string };

const EMPTY = { name: "", email: "", phone: "", license: "QASP-S", orderRef: "", supervisorScope: "all", supervisorIds: [] as string[], interviewDone: false, interviewSupervisorId: "", wantsToContinue: false };
const when = (iso: string) => (iso ? new Intl.DateTimeFormat("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh", dateStyle: "medium" }).format(new Date(iso)) : "");

/** Paid initial-interview requests (عصارة orders): open one, then follow it to activation. */
export default function AssistantIntake({ supervisors, onChanged }: { supervisors: Supervisor[]; onChanged?: () => void }) {
  const [form, setForm] = useState(EMPTY);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [showClosed, setShowClosed] = useState(false);

  const load = useCallback(async () => {
    try { setRows((await assistantFetch("/api/assistant?intakes=1")).intakes); } catch { setRows([]); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));
  const toggle = (id: string) => set({ supervisorIds: form.supervisorIds.includes(id) ? form.supervisorIds.filter((x) => x !== id) : [...form.supervisorIds, id] });

  const submit = async () => {
    setBusy(true); setNote(null);
    try {
      const result = await assistantFetch("/api/assistant", { action: "intake", ...form });
      const done: Record<string, string> = {
        awaiting_booking: "فُتح الطلب ووصل المتدرب بريد تفعيل الحساب وحجز المقابلة.",
        awaiting_decision: "سُجّلت المقابلة، ووصل المتدرب بريد التفعيل لتسجيل قراره.",
        awaiting_quote: "سُجّلت المقابلة ورغبة الاستمرار، ووصل المحاسب طلب عرض السعر.",
      };
      const mailNote = result.status !== "awaiting_quote" && !result.emailed ? " تعذّر إرسال البريد؛ أبلغ الإدارة لإعادة إرسال الدعوة." : "";
      setNote({ ok: !mailNote, text: (done[result.status] || "فُتح الطلب.") + (result.attached ? " رُبط الطلب بملف المتدرب الموجود." : "") + mailNote });
      setForm(EMPTY);
      await load(); onChanged?.();
    } catch (error) {
      setNote({ ok: false, text: error instanceof Error ? error.message : "تعذّر فتح الطلب." });
    } finally { setBusy(false); }
  };

  const shown = (rows || []).filter((r) => showClosed || r.open);
  return <>
    <section aria-labelledby="intake-board">
      <div className="assistant-row" style={{ justifyContent: "space-between" }}>
        <h2 id="intake-board">طلبات المقابلات الأولية</h2>
        <div className="assistant-row">
          <label className="assistant-choice"><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />عرض المكتملة</label>
          <button disabled={busy} onClick={() => void load()}>تحديث</button>
        </div>
      </div>
      {rows === null ? <p>جارٍ التحميل…</p> : !shown.length ? <p><small>لا طلبات مفتوحة.</small></p> : <div className="assistant-scroll"><table>
        <thead><tr><th>المتدرب</th><th>طلب عصارة</th><th>المشرف</th><th>المرحلة الحالية</th><th>آخر تحديث</th></tr></thead>
        <tbody>{shown.map((r) => <tr key={r.id}><td>{r.name}<br /><small dir="ltr">{r.email}</small></td><td>{r.orderRef}</td><td>{r.supervisorName || "—"}</td><td><span className={`intake-step is-${r.status}`}>{r.step}</span></td><td>{when(r.updatedAt)}</td></tr>)}</tbody>
      </table></div>}
    </section>

    <details open={false}><summary>فتح طلب مقابلة أولية (مدفوع عبر عصارة)</summary>
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="assistant-grid">
          <label>الاسم<input required maxLength={200} value={form.name} onChange={(e) => set({ name: e.target.value })} /></label>
          <label>البريد<input required type="email" dir="ltr" value={form.email} onChange={(e) => set({ email: e.target.value })} /></label>
          <label>الجوال<input required dir="ltr" inputMode="tel" value={form.phone} onChange={(e) => set({ phone: e.target.value })} /></label>
          <label>المسار<select value={form.license} onChange={(e) => set({ license: e.target.value })}><option>QASP-S</option><option>QBA</option></select></label>
          <label>رقم طلب عصارة<input required maxLength={80} value={form.orderRef} onChange={(e) => set({ orderRef: e.target.value })} /></label>
        </div>
        <fieldset className="intake-fieldset">
          <legend>المشرفون المتاحون للحجز</legend>
          <label className="assistant-choice"><input type="radio" name="scope" checked={form.supervisorScope === "all"} onChange={() => set({ supervisorScope: "all", supervisorIds: [] })} />جميع المشرفين المتاحين</label>
          <label className="assistant-choice"><input type="radio" name="scope" checked={form.supervisorScope === "list"} onChange={() => set({ supervisorScope: "list" })} />مشرفون محددون</label>
          {form.supervisorScope === "list" && <div className="intake-sup-list">{supervisors.map((s) => (
            <label key={s.id} className="assistant-choice"><input type="checkbox" checked={form.supervisorIds.includes(s.id)} onChange={() => toggle(s.id)} />{s.name}</label>
          ))}</div>}
        </fieldset>
        <fieldset className="intake-fieldset">
          <legend>حالة المقابلة</legend>
          <label className="assistant-choice"><input type="checkbox" checked={form.interviewDone} onChange={(e) => set({ interviewDone: e.target.checked, ...(e.target.checked ? {} : { interviewSupervisorId: "", wantsToContinue: false }) })} />تمت المقابلة الأولية</label>
          {form.interviewDone && <>
            <label>المشرف الذي أجرى المقابلة<select required value={form.interviewSupervisorId} onChange={(e) => set({ interviewSupervisorId: e.target.value })}><option value="">اختيار المشرف</option>{supervisors.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            <label className="assistant-choice"><input type="checkbox" checked={form.wantsToContinue} onChange={(e) => set({ wantsToContinue: e.target.checked })} />المتدرب يرغب بالاستمرار، أرسل طلب عرض السعر للمحاسب الآن</label>
          </>}
        </fieldset>
        <p><small>{!form.interviewDone ? "يصل المتدرب بريد لتفعيل حسابه وحجز المقابلة مع المشرفين المحددين." : form.wantsToContinue ? "لن يصل المتدرب بريد الآن؛ يصله عرض السعر من المحاسب." : "يصل المتدرب بريد لتفعيل حسابه وتسجيل قراره بالاستمرار."}</small></p>
        <button disabled={busy}>{busy ? "جارٍ الفتح…" : "فتح الطلب"}</button>
      </form>
    </details>
    {note && <p role="status" className="assistant-status" style={note.ok ? { background: "#ecfdf5", color: "#065f46" } : undefined}>{note.text}</p>}
  </>;
}
