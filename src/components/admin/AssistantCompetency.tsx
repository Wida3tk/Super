"use client";
import { useCallback, useEffect, useState } from "react";
import { assistantFetch } from "@/lib/auth/assistantClient";
import { TRACK_LABEL } from "@/lib/competency/model";

export type CompetencyRow = { id: string; name: string; email: string; phone: string; track: string; stage: string; stageLabel: string; evaluatorId: string; evaluatorName: string; deadline: string; createdAt: string };
type Evaluator = { id: string; name: string };
const emptyForm = { name: "", email: "", phone: "", track: "new", paidAt: "", evaluatorId: "" };

/** ABAT competency candidates: link each to an evaluator, or move them to another one. */
export default function AssistantCompetency({ onRows }: { onRows?: (rows: CompetencyRow[]) => void }) {
  const [rows, setRows] = useState<CompetencyRow[] | null>(null);
  const [evaluators, setEvaluators] = useState<Evaluator[]>([]);
  const [pick, setPick] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [filter, setFilter] = useState<"waiting" | "all">("waiting");
  const [search, setSearch] = useState("");
  const [canCreate, setCanCreate] = useState(false);
  const [composing, setComposing] = useState(false);
  const [form, setForm] = useState(emptyForm);

  const load = useCallback(async () => {
    try {
      const data = await assistantFetch("/api/assistant?competency=1");
      setRows(data.candidates); setEvaluators(data.evaluators); setCanCreate(data.canCreate === true); onRows?.(data.candidates);
    } catch (error) {
      setRows([]); setNote({ ok: false, text: error instanceof Error ? error.message : "تعذّر التحميل." });
    }
  }, [onRows]);
  useEffect(() => { void load(); }, [load]);

  const link = async (r: CompetencyRow) => {
    const evaluatorId = pick[r.id];
    const evaluator = evaluators.find((e) => e.id === evaluatorId);
    if (!evaluator) return;
    const question = r.evaluatorId
      ? `نقل ${r.name} من ${r.evaluatorName || "المقيّم الحالي"} إلى ${evaluator.name}؟`
      : `إسناد ${r.name} إلى ${evaluator.name}؟ يصل المتدرب بريد بدء الخدمة وإنشاء كلمة المرور.`;
    if (!confirm(question)) return;
    setBusy(r.id); setNote(null);
    try {
      const out = await assistantFetch("/api/assistant", { action: "competency_link", candidateId: r.id, evaluatorId });
      setNote({ ok: true, text: out.message });
      setPick((p) => ({ ...p, [r.id]: "" }));
      await load();
    } catch (error) {
      setNote({ ok: false, text: error instanceof Error ? error.message : "تعذّر الإسناد." });
    } finally { setBusy(""); }
  };

  const create = async () => {
    setBusy("new"); setNote(null);
    try {
      const out = await assistantFetch("/api/assistant", { action: "competency_create", ...form });
      setNote({ ok: true, text: out.message });
      setForm(emptyForm); setComposing(false); setFilter(out.linked ? "all" : "waiting"); setSearch("");
      await load();
    } catch (error) {
      setNote({ ok: false, text: error instanceof Error ? error.message : "تعذّرت الإضافة." });
    } finally { setBusy(""); }
  };

  const q = search.trim().toLowerCase();
  const waiting = (rows || []).filter((r) => !r.evaluatorId);
  const shown = (filter === "waiting" ? waiting : rows || []).filter((r) => !q || `${r.name} ${r.email} ${r.phone}`.toLowerCase().includes(q));

  return <section className="aw-card" aria-labelledby="competency-board">
    <div className="aw-section-head">
      <div><h2 id="competency-board" className="aw-h2">تقييم الكفاءة</h2><p className="aw-foot">أسند كل متدرب لمقيّم كفاءة، أو انقله لمقيّم آخر عند الحاجة.{canCreate ? "" : " تسجيل المتدربين الجدد يبقى من الإدارة."}</p></div>
      {canCreate && <button type="button" className="aw-btn is-primary" aria-expanded={composing} onClick={() => setComposing((v) => !v)}>{composing ? "إغلاق النموذج" : "+ إضافة متدرب"}</button>}
    </div>
    {note && <p role="status" className={`aw-toast ${note.ok ? "is-ok" : "is-bad"}`}>{note.text}<button type="button" aria-label="إغلاق" onClick={() => setNote(null)}>×</button></p>}
    {canCreate && composing && <form className="aw-compose" onSubmit={(e) => { e.preventDefault(); void create(); }}>
      <div className="aw-grid">
        <label>الاسم الكامل<input required maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label>البريد الإلكتروني<input required type="email" dir="ltr" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
        <label>الجوال<input type="tel" dir="ltr" maxLength={40} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
        <label>المسار<select value={form.track} onChange={(e) => setForm({ ...form, track: e.target.value })}><option value="new">{TRACK_LABEL.new}</option><option value="renewal">{TRACK_LABEL.renewal}</option></select></label>
        <label>تاريخ الدفع<input required type="date" max={new Date().toISOString().slice(0, 10)} value={form.paidAt} onChange={(e) => setForm({ ...form, paidAt: e.target.value })} /></label>
        <label>المقيّم<select value={form.evaluatorId} onChange={(e) => setForm({ ...form, evaluatorId: e.target.value })}><option value="">أحدده لاحقًا</option>{evaluators.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
      </div>
      <p className="aw-hint">مدة الخدمة 3 أشهر من تاريخ الدفع. {form.evaluatorId ? "يصل المتدرب بريد بدء الخدمة وإنشاء كلمة المرور، ويصل المقيّم إشعار." : "لن يصل المتدرب بريد حتى تسنده لمقيّم."}</p>
      <button className="aw-btn is-primary" disabled={!!busy}>{busy === "new" ? "جارٍ الإضافة…" : "إضافة المتدرب"}</button>
    </form>}
    <div className="aw-toolbar">
      <div className="aw-seg" role="tablist" aria-label="تصفية">
        <button type="button" role="tab" aria-selected={filter === "waiting"} className={filter === "waiting" ? "is-on" : ""} onClick={() => setFilter("waiting")}>بانتظار مقيّم<em>{waiting.length}</em></button>
        <button type="button" role="tab" aria-selected={filter === "all"} className={filter === "all" ? "is-on" : ""} onClick={() => setFilter("all")}>كل الملفات المفتوحة<em>{rows?.length || 0}</em></button>
      </div>
      <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="بحث بالاسم أو البريد أو الجوال" aria-label="بحث في متدربي تقييم الكفاءة" />
      <button type="button" className="aw-btn" disabled={!!busy} onClick={() => void load()}>تحديث</button>
    </div>
    {!evaluators.length && rows !== null && <p className="aw-hint">لا يوجد مقيّم كفاءة ضمن نطاقك. تضيفه الإدارة من صفحة المساعدين الإداريين.</p>}
    {rows === null ? <p className="aw-empty">جارٍ التحميل…</p> : !shown.length ? <div className="aw-placeholder"><span>✨</span><p>{filter === "waiting" ? "كل المتدربين مسندون لمقيّمين." : "لا ملفات مفتوحة."}</p></div> : <ul className="aw-intakes">
      {shown.map((r) => (
        <li key={r.id} className={`aw-intake ${r.evaluatorId ? "" : "is-action"}`}>
          <div className="aw-intake-top">
            <div><b>{r.name}</b><small dir="ltr">{r.email}</small></div>
            <span className={`aw-pill ${r.evaluatorId ? "" : "is-pending"}`}>{r.evaluatorId ? r.stageLabel : "بانتظار مقيّم"}</span>
          </div>
          <div className="aw-intake-meta">
            <span>المسار <b>{r.track}</b></span>
            <span>المقيّم <b>{r.evaluatorName || "لم يُحدد"}</b></span>
            {r.deadline && <span>نهاية الخدمة <b>{r.deadline}</b></span>}
          </div>
          <div className="aw-assign">
            <select aria-label={`المقيّم لـ ${r.name}`} value={pick[r.id] || ""} disabled={!!busy || !evaluators.length} onChange={(e) => setPick((p) => ({ ...p, [r.id]: e.target.value }))}>
              <option value="">{r.evaluatorId ? "نقل إلى مقيّم آخر" : "اختيار المقيّم"}</option>
              {evaluators.filter((e) => e.id !== r.evaluatorId).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
            <button type="button" className={`aw-btn ${r.evaluatorId ? "" : "is-primary"}`} disabled={!!busy || !pick[r.id]} onClick={() => void link(r)}>{busy === r.id ? "جارٍ الحفظ…" : r.evaluatorId ? "نقل" : "إسناد"}</button>
          </div>
        </li>
      ))}
    </ul>}
  </section>;
}
