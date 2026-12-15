"use client";
import { useCallback, useEffect, useState } from "react";
import { assistantFetch } from "@/lib/auth/assistantClient";

type Supervisor = { id: string; name: string };
export type IntakeRow = { id: string; name: string; email: string; orderRef: string; status: string; step: string; open: boolean; supervisorName: string; createdAt: string; updatedAt: string };

const EMPTY = { name: "", email: "", phone: "", license: "QASP-S", orderRef: "", supervisorScope: "all", supervisorIds: [] as string[], interviewDone: false, interviewSupervisorId: "", wantsToContinue: false };
const when = (iso: string) => (iso ? new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { timeZone: "Asia/Riyadh", dateStyle: "medium" }).format(new Date(iso)) : "");

/** The journey shown on every request card; each status lights the steps up to where it stands. */
const STEPS = ["الطلب", "المقابلة", "القرار", "عرض السعر", "التفعيل"];
const AT: Record<string, number> = { awaiting_booking: 1, interview_booked: 1, awaiting_decision: 2, declined: 2, awaiting_quote: 3, quote_sent: 3, activated: 5, cancelled: -1 };
const FILTERS = [
  { key: "open", label: "المفتوحة" },
  { key: "action", label: "تحتاج متابعة" },
  { key: "all", label: "الكل" },
] as const;
const needsAction = (r: IntakeRow) => r.open && ["awaiting_booking", "awaiting_decision", "declined"].includes(r.status);

/** Paid initial-interview requests (عصارة orders): open one, then follow it to activation. */
export default function AssistantIntake({ supervisors, onChanged, onRows }: { supervisors: Supervisor[]; onChanged?: () => void; onRows?: (rows: IntakeRow[]) => void }) {
  const [form, setForm] = useState(EMPTY);
  const [rows, setRows] = useState<IntakeRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("open");
  const [composing, setComposing] = useState(false);
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    let next: IntakeRow[] = [];
    try { next = (await assistantFetch("/api/assistant?intakes=1")).intakes; } catch { /* show empty */ }
    setRows(next); onRows?.(next);
  }, [onRows]);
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
      const mailNote = result.status !== "awaiting_quote" && !result.emailed ? " تعذّر إرسال البريد؛ أرسل التفعيل من ملف المتدرب في تبويب المتدربين." : "";
      setNote({ ok: !mailNote, text: (done[result.status] || "فُتح الطلب.") + (result.attached ? " رُبط الطلب بملف المتدرب الموجود." : "") + mailNote });
      setForm(EMPTY); setComposing(false);
      await load(); onChanged?.();
    } catch (error) {
      setNote({ ok: false, text: error instanceof Error ? error.message : "تعذّر فتح الطلب." });
    } finally { setBusy(false); }
  };

  const q = search.trim().toLowerCase();
  const shown = (rows || []).filter((r) => (filter === "all" || (filter === "open" ? r.open : needsAction(r))) && (!q || `${r.name} ${r.email} ${r.orderRef}`.toLowerCase().includes(q)));
  const count = (key: (typeof FILTERS)[number]["key"]) => (rows || []).filter((r) => key === "all" || (key === "open" ? r.open : needsAction(r))).length;

  return <section className="aw-card" aria-labelledby="intake-board">
    <div className="aw-section-head">
      <div><h2 id="intake-board" className="aw-h2">طلبات المقابلات الأولية</h2><p className="aw-foot">الطلبات المدفوعة عبر عصارة من فتح الطلب حتى تفعيل الخدمة.</p></div>
      <button type="button" className="aw-btn is-primary" aria-expanded={composing} onClick={() => setComposing((v) => !v)}>{composing ? "إغلاق النموذج" : "+ طلب مقابلة جديد"}</button>
    </div>

    {note && <p role="status" className={`aw-toast ${note.ok ? "is-ok" : "is-bad"}`}>{note.text}<button type="button" aria-label="إغلاق" onClick={() => setNote(null)}>×</button></p>}

    {composing && <form className="aw-compose" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div className="aw-grid">
        <label>الاسم<input required maxLength={200} value={form.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label>البريد<input required type="email" dir="ltr" value={form.email} onChange={(e) => set({ email: e.target.value })} /></label>
        <label>الجوال<input required dir="ltr" inputMode="tel" value={form.phone} onChange={(e) => set({ phone: e.target.value })} /></label>
        <label>المسار<select value={form.license} onChange={(e) => set({ license: e.target.value })}><option>QASP-S</option><option>QBA</option></select></label>
        <label>رقم طلب عصارة<input required maxLength={80} value={form.orderRef} onChange={(e) => set({ orderRef: e.target.value })} /></label>
      </div>
      <fieldset className="aw-fieldset">
        <legend>المشرفون المتاحون للحجز</legend>
        <div className="aw-seg">
          <label className={form.supervisorScope === "all" ? "is-on" : ""}><input type="radio" name="scope" checked={form.supervisorScope === "all"} onChange={() => set({ supervisorScope: "all", supervisorIds: [] })} />جميع المشرفين المتاحين</label>
          <label className={form.supervisorScope === "list" ? "is-on" : ""}><input type="radio" name="scope" checked={form.supervisorScope === "list"} onChange={() => set({ supervisorScope: "list" })} />مشرفون محددون</label>
        </div>
        {form.supervisorScope === "list" && <div className="aw-chipset">{supervisors.map((s) => (
          <label key={s.id} className={form.supervisorIds.includes(s.id) ? "is-on" : ""}><input type="checkbox" checked={form.supervisorIds.includes(s.id)} onChange={() => toggle(s.id)} />{s.name}</label>
        ))}</div>}
      </fieldset>
      <fieldset className="aw-fieldset">
        <legend>حالة المقابلة</legend>
        <label className="aw-check"><input type="checkbox" checked={form.interviewDone} onChange={(e) => set({ interviewDone: e.target.checked, ...(e.target.checked ? {} : { interviewSupervisorId: "", wantsToContinue: false }) })} />تمت المقابلة الأولية</label>
        {form.interviewDone && <>
          <label>المشرف الذي أجرى المقابلة<select required value={form.interviewSupervisorId} onChange={(e) => set({ interviewSupervisorId: e.target.value })}><option value="">اختيار المشرف</option>{supervisors.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label className="aw-check"><input type="checkbox" checked={form.wantsToContinue} onChange={(e) => set({ wantsToContinue: e.target.checked })} />المتدرب يرغب بالاستمرار، أرسل طلب عرض السعر للمحاسب الآن</label>
        </>}
      </fieldset>
      <p className="aw-hint">{!form.interviewDone ? "يصل المتدرب بريد لتفعيل حسابه وحجز المقابلة مع المشرفين المحددين." : form.wantsToContinue ? "لن يصل المتدرب بريد الآن؛ يصله عرض السعر من المحاسب." : "يصل المتدرب بريد لتفعيل حسابه وتسجيل قراره بالاستمرار."}</p>
      <button className="aw-btn is-primary" disabled={busy}>{busy ? "جارٍ الفتح…" : "فتح الطلب"}</button>
    </form>}

    <div className="aw-toolbar">
      <div className="aw-seg" role="tablist" aria-label="تصفية الطلبات">
        {FILTERS.map((f) => <button key={f.key} type="button" role="tab" aria-selected={filter === f.key} className={filter === f.key ? "is-on" : ""} onClick={() => setFilter(f.key)}>{f.label}<em>{count(f.key)}</em></button>)}
      </div>
      <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="بحث بالاسم أو رقم الطلب" aria-label="بحث في الطلبات" />
      <button type="button" className="aw-btn" disabled={busy} onClick={() => void load()}>تحديث</button>
    </div>

    {rows === null ? <p className="aw-empty">جارٍ التحميل…</p> : !shown.length ? <div className="aw-placeholder"><span>✨</span><p>لا طلبات هنا.</p></div> : <ul className="aw-intakes">
      {shown.map((r) => {
        const at = AT[r.status] ?? 0;
        return <li key={r.id} className={`aw-intake ${needsAction(r) ? "is-action" : ""} ${r.status === "cancelled" ? "is-cancelled" : ""}`}>
          <div className="aw-intake-top">
            <div><b>{r.name}</b><small dir="ltr">{r.email}</small></div>
            <span className={`aw-pill is-${r.status}`}>{r.step}</span>
          </div>
          <ol className="aw-steps" aria-label={`المرحلة: ${r.step}`}>
            {STEPS.map((label, i) => <li key={label} className={at < 0 ? "" : i < at || at === 5 ? "is-done" : i === at ? "is-now" : ""}><i />{label}</li>)}
          </ol>
          <div className="aw-intake-meta">
            <span>طلب عصارة <b dir="ltr">{r.orderRef || "—"}</b></span>
            <span>المشرف <b>{r.supervisorName || "لم يُحدد"}</b></span>
            <span>آخر تحديث <b>{when(r.updatedAt)}</b></span>
          </div>
        </li>;
      })}
    </ul>}
  </section>;
}
