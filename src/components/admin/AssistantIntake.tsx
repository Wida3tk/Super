"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { assistantFetch } from "@/lib/auth/assistantClient";
import { POST_LICENSE_LABEL, postLicenseTag } from "@/lib/postLicense";

type Supervisor = { id: string; name: string };
export type FollowUp = { late: boolean; owner: "trainee" | "supervisor" | "accountant" | "assistant"; ownerLabel: string; reason: string; days: number };
export type IntakeRow = {
  id: string; name: string; email: string; orderRef: string; status: string; license: string; serviceType: "fieldwork" | "post_license"; step: string; open: boolean; supervisorName: string; createdAt: string; updatedAt: string;
  followUp: FollowUp | null; bookingDate: string; supervisorScope: "all" | "list"; supervisorIds: string[]; bookedSupervisorId: string;
  can: { remind: boolean; record: boolean; cancel: boolean }; lastReminder: string; autoReminders: number; cancelReason: string;
};
export const isLate = (r: IntakeRow) => r.open && !!r.followUp?.late;

const EMPTY = { name: "", email: "", phone: "", serviceType: "fieldwork", license: "QASP-S", orderRef: "", supervisorScope: "all", supervisorIds: [] as string[], interviewDone: false, interviewSupervisorId: "", wantsToContinue: false };
const when = (iso: string) => (iso ? new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { timeZone: "Asia/Riyadh", dateStyle: "medium" }).format(new Date(iso)) : "");

/** The journey shown on every request card; each status lights the steps up to where it stands. */
const STEPS = ["الطلب", "المقابلة", "القرار", "عرض السعر", "التفعيل"];
const AT: Record<string, number> = { awaiting_booking: 1, interview_booked: 1, awaiting_decision: 2, declined: 2, awaiting_quote: 3, quote_sent: 3, activated: 5, cancelled: -1 };
const FILTERS = [
  { key: "late", label: "المتأخرة" },
  { key: "open", label: "المفتوحة" },
  { key: "all", label: "الكل" },
] as const;
type FilterKey = (typeof FILTERS)[number]["key"];
const OWNERS = [
  { key: "trainee", label: "المتدرب" }, { key: "supervisor", label: "المشرف" }, { key: "accountant", label: "المحاسب" }, { key: "assistant", label: "المساعد" },
] as const;
const matches = (r: IntakeRow, key: FilterKey) => key === "all" || (key === "open" ? r.open : isLate(r));
const ago = (iso: string) => {
  const hours = Math.floor((Date.now() - Date.parse(iso)) / 3_600_000);
  return !Number.isFinite(hours) ? "" : hours < 1 ? "قبل دقائق" : hours < 24 ? "اليوم" : hours < 48 ? "أمس" : `قبل ${Math.floor(hours / 24)} أيام`;
};

/** Paid initial-interview requests (عصارة orders): open one, then follow it to activation. */
export default function AssistantIntake({ supervisors, onChanged, onRows }: { supervisors: Supervisor[]; onChanged?: () => void; onRows?: (rows: IntakeRow[]) => void }) {
  const [form, setForm] = useState(EMPTY);
  const [rows, setRows] = useState<IntakeRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [filter, setFilter] = useState<FilterKey>("open");
  const [owner, setOwner] = useState<string>("");
  const [panel, setPanel] = useState<{ id: string; kind: "record" | "cancel" } | null>(null);
  const [record, setRecord] = useState({ supervisorId: "", wantsToContinue: false });
  const [reason, setReason] = useState("");
  const [working, setWorking] = useState("");
  const [composing, setComposing] = useState(false);
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    let next: IntakeRow[] = [];
    try { next = (await assistantFetch("/api/assistant?intakes=1")).intakes; } catch { /* show empty */ }
    setRows(next); onRows?.(next);
    // Start on the late requests when there are any.
    if (!loaded.current && next.some(isLate)) setFilter("late");
    loaded.current = true;
  }, [onRows]);
  const loaded = useRef(false);
  useEffect(() => { void load(); }, [load]);

  const act = async (id: string, body: Record<string, unknown>) => {
    setWorking(id); setNote(null);
    try {
      const result = await assistantFetch("/api/assistant", { traineeId: id, ...body });
      setNote({ ok: true, text: result.message || "تم." });
      setPanel(null); setReason(""); setRecord({ supervisorId: "", wantsToContinue: false });
      await load(); onChanged?.();
    } catch (error) {
      setNote({ ok: false, text: error instanceof Error ? error.message : "تعذّر تنفيذ العملية." });
    } finally { setWorking(""); }
  };
  const openPanel = (r: IntakeRow, kind: "record" | "cancel") => {
    if (panel?.id === r.id && panel.kind === kind) { setPanel(null); return; }
    setPanel({ id: r.id, kind }); setReason("");
    setRecord({ supervisorId: r.bookedSupervisorId || "", wantsToContinue: false });
  };
  const choices = (r: IntakeRow) => r.bookedSupervisorId ? supervisors.filter((s) => s.id === r.bookedSupervisorId)
    : r.supervisorScope === "all" ? supervisors : supervisors.filter((s) => r.supervisorIds.includes(s.id));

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
  const shown = (rows || []).filter((r) => matches(r, filter) && (!owner || (r.open && r.followUp?.owner === owner)) && (!q || `${r.name} ${r.email} ${r.orderRef}`.toLowerCase().includes(q)));
  const count = (key: FilterKey) => (rows || []).filter((r) => matches(r, key)).length;
  const late = (rows || []).filter(isLate);

  return <section className="aw-card" aria-labelledby="intake-board">
    <div className="aw-section-head">
      <div><h2 id="intake-board" className="aw-h2">طلبات المقابلات الأولية</h2><p className="aw-foot">الطلبات المدفوعة عبر عصارة من فتح الطلب حتى تفعيل الخدمة. يذكّر النظام المتدرب تلقائيًا إذا تأخر في الحجز أو القرار، ويصلك ملخص بالمتأخر كل يوم عمل.</p></div>
      <button type="button" className="aw-btn is-primary" aria-expanded={composing} onClick={() => setComposing((v) => !v)}>{composing ? "إغلاق النموذج" : "+ طلب مقابلة جديد"}</button>
    </div>

    {note && <p role="status" className={`aw-toast ${note.ok ? "is-ok" : "is-bad"}`}>{note.text}<button type="button" aria-label="إغلاق" onClick={() => setNote(null)}>×</button></p>}

    {composing && <form className="aw-compose" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div className="aw-grid">
        <label>الاسم<input required maxLength={200} value={form.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label>البريد<input required type="email" dir="ltr" value={form.email} onChange={(e) => set({ email: e.target.value })} /></label>
        <label>الجوال<input required dir="ltr" inputMode="tel" value={form.phone} onChange={(e) => set({ phone: e.target.value })} /></label>
        <label>الخدمة<select value={form.serviceType} onChange={(e) => set({ serviceType: e.target.value, license: e.target.value === "fieldwork" && form.license === "ABAT" ? "QASP-S" : form.license })}><option value="fieldwork">إشراف الخبرة الميدانية</option><option value="post_license">{POST_LICENSE_LABEL}</option></select></label>
        <label>{form.serviceType === "post_license" ? "رخصة المتدرب" : "المسار"}<select value={form.license} onChange={(e) => set({ license: e.target.value })}>{form.serviceType === "post_license" && <option>ABAT</option>}<option>QASP-S</option><option>QBA</option></select></label>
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
    <div className="aw-owners" role="group" aria-label="بانتظار من">
      <span>بانتظار:</span>
      <button type="button" className={!owner ? "is-on" : ""} aria-pressed={!owner} onClick={() => setOwner("")}>الجميع</button>
      {OWNERS.map((o) => {
        const n = (rows || []).filter((r) => r.open && r.followUp?.owner === o.key && matches(r, filter)).length;
        const lateN = late.filter((r) => r.followUp?.owner === o.key).length;
        return <button key={o.key} type="button" className={owner === o.key ? "is-on" : ""} aria-pressed={owner === o.key} onClick={() => setOwner(owner === o.key ? "" : o.key)}>
          {o.label}<em>{n}</em>{lateN > 0 && <i title="متأخرة">{lateN} متأخرة</i>}
        </button>;
      })}
    </div>

    {rows === null ? <p className="aw-empty">جارٍ التحميل…</p> : !shown.length ? <div className="aw-placeholder"><span>✨</span><p>لا طلبات هنا.</p></div> : <ul className="aw-intakes">
      {shown.map((r) => {
        const at = AT[r.status] ?? 0;
        const f = r.open ? r.followUp : null;
        const busyHere = working === r.id;
        return <li key={r.id} className={`aw-intake ${isLate(r) ? "is-late" : ""} ${r.status === "cancelled" ? "is-cancelled" : ""}`}>
          <div className="aw-intake-top">
            <div><b>{r.name}</b><small dir="ltr">{r.email}</small></div>
            <span className={`aw-pill is-${r.status}`}>{r.step}</span>
          </div>
          <ol className="aw-steps" aria-label={`المرحلة: ${r.step}`}>
            {STEPS.map((label, i) => <li key={label} className={at < 0 ? "" : i < at || at === 5 ? "is-done" : i === at ? "is-now" : ""}><i />{label}</li>)}
          </ol>
          {f && <p className={`aw-follow ${f.late ? "is-late" : ""}`}>
            <span className={`aw-owner is-${f.owner}`}>بانتظار {f.ownerLabel}</span>
            <span>{f.late && <b>متأخر: </b>}{f.reason}</span>
          </p>}
          {r.status === "cancelled" && r.cancelReason && <p className="aw-follow"><span>سبب الإلغاء: {r.cancelReason}</span></p>}
          <div className="aw-intake-meta">
            <span>الخدمة <b>{r.serviceType === "post_license" ? postLicenseTag(r.license) : r.license || "—"}</b></span>
            <span>طلب عصارة <b dir="ltr">{r.orderRef || "—"}</b></span>
            <span>المشرف <b>{r.supervisorName || "لم يُحدد"}</b></span>
            {r.bookingDate && r.status === "interview_booked" && <span>موعد المقابلة <b dir="ltr">{r.bookingDate}</b></span>}
            <span>آخر تحديث <b>{when(r.updatedAt)}</b></span>
            {r.open && r.lastReminder && <span>آخر تذكير <b>{ago(r.lastReminder)}</b>{r.autoReminders > 0 && ` · ${r.autoReminders === 1 ? "تذكير تلقائي واحد" : "تذكيران تلقائيان"}`}</span>}
          </div>
          {(r.can.remind || r.can.record || r.can.cancel) && <div className="aw-intake-actions">
            {r.can.remind && <button type="button" className="aw-btn is-soft" disabled={busyHere} onClick={() => void act(r.id, { action: "intake_remind" })}>{busyHere ? "جارٍ الإرسال…" : "تذكير المتدرب"}</button>}
            {r.can.record && <button type="button" className="aw-btn is-soft" aria-expanded={panel?.id === r.id && panel.kind === "record"} onClick={() => openPanel(r, "record")}>تسجيل المقابلة</button>}
            {r.can.cancel && <button type="button" className="aw-btn is-ghost" aria-expanded={panel?.id === r.id && panel.kind === "cancel"} onClick={() => openPanel(r, "cancel")}>إلغاء الطلب</button>}
          </div>}
          {panel?.id === r.id && panel.kind === "record" && <form className="aw-inline" onSubmit={(e) => { e.preventDefault(); void act(r.id, { action: "intake_interview", ...record }); }}>
            <label>المشرف الذي أجرى المقابلة<select required value={record.supervisorId} disabled={!!r.bookedSupervisorId} onChange={(e) => setRecord({ ...record, supervisorId: e.target.value })}>
              <option value="">اختيار المشرف</option>{choices(r).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></label>
            <label className="aw-check"><input type="checkbox" checked={record.wantsToContinue} onChange={(e) => setRecord({ ...record, wantsToContinue: e.target.checked })} />المتدرب يرغب بالاستمرار، أرسل طلب عرض السعر للمحاسب</label>
            <p className="aw-hint">{record.wantsToContinue ? "يصل المحاسب طلب عرض السعر الآن." : "يصل المتدرب بريد لتسجيل قراره من صفحته."}</p>
            <div className="aw-inline-actions">
              <button className="aw-btn is-primary" disabled={busyHere || !record.supervisorId}>{busyHere ? "جارٍ الحفظ…" : "تسجيل"}</button>
              <button type="button" className="aw-btn is-ghost" onClick={() => setPanel(null)}>تراجع</button>
            </div>
          </form>}
          {panel?.id === r.id && panel.kind === "cancel" && <form className="aw-inline" onSubmit={(e) => { e.preventDefault(); void act(r.id, { action: "intake_cancel", reason }); }}>
            <label>سبب الإلغاء<input required maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثل: استرداد الرسوم، أو طلب مكرر" /></label>
            <p className="aw-hint">يُغلق الطلب ويتوقف الحجز والتذكيرات. لا يصل المتدرب أي بريد.</p>
            <div className="aw-inline-actions">
              <button className="aw-btn is-danger" disabled={busyHere || !reason.trim()}>{busyHere ? "جارٍ الإلغاء…" : "تأكيد الإلغاء"}</button>
              <button type="button" className="aw-btn is-ghost" onClick={() => setPanel(null)}>تراجع</button>
            </div>
          </form>}
        </li>;
      })}
    </ul>}
  </section>;
}
