"use client";

import { useCallback, useEffect, useState } from "react";
import { CLEARANCE_LOG_LABEL, CLEARANCE_STATUS_LABEL, clearanceOpen, type Clearance, type ClearanceData, type ClearanceStatus } from "@/lib/clearance/model";
import "@/styles/agreements.css";

type Row = Omit<Clearance, "signature" | "tokenHash">;
const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const when = (iso?: string) => (iso ? new Intl.DateTimeFormat("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : "");
const FILTERS: { key: string; label: string; match: (s: ClearanceStatus) => boolean }[] = [
  { key: "open", label: "قيد الإجراء", match: clearanceOpen },
  { key: "finance", label: "بانتظار المالية", match: (s) => s === "finance" || s === "due" },
  { key: "signing", label: "بانتظار التوقيع", match: (s) => s === "signing" },
  { key: "done", label: "مكتملة", match: (s) => s === "signed" || s === "not_required" },
];
const PILL: Record<ClearanceStatus, string> = { finance: "is-act", due: "is-act", signing: "", signed: "is-done", not_required: "is-off" };

/**
 * Financial clearances, the same path as the certificates system: when a trainee reaches the
 * «المخالصة المالية» stage the accountant chooses no amount, amount due then paid, or not required;
 * issuing emails the trainee a link to review, agree and draw a signature.
 */
export default function ClearancesPanel() {
  const [rows, setRows] = useState<Row[]>([]);
  const [plans, setPlans] = useState<Record<string, { total: number; paid: number }>>({});
  const [loaded, setLoaded] = useState(false);
  const [filter, setFilter] = useState("open");
  const [open, setOpen] = useState("");
  const [form, setForm] = useState<ClearanceData>({ program: "", hours: "", total: "", start: "", clearDate: "" });
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/finance/clearances", { cache: "no-store" });
    if (!res.ok) return setMsg({ ok: false, text: "تعذّر تحميل المخالصات." });
    const data = await res.json();
    setRows(data.clearances);
    setPlans(data.plans || {});
    setLoaded(true);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const post = async (body: Record<string, unknown>, id: string) => {
    setBusy(id);
    setMsg(null);
    const res = await fetch("/api/finance/clearances", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    setBusy("");
    setMsg({ ok: res.ok, text: data.message || (res.ok ? "تم." : "تعذّر تنفيذ الإجراء.") });
    if (res.ok) { setOpen(""); await load(); }
  };
  const decide = (c: Row, outcome: string) => {
    if (outcome === "none" && !confirm(`تسجيل أن ${c.trainee.name} لا يحتاج مخالصة مالية؟`)) return;
    if ((outcome === "paid" || outcome === "nodue") && !confirm(`إصدار المخالصة وإرسالها إلى ${c.trainee.email} للتوقيع؟`)) return;
    void post({ action: "decide", id: c.id, outcome, data: form }, c.id);
  };
  const edit = (c: Row) => { setOpen(open === c.id ? "" : c.id); setForm(c.data); };

  const counts = Object.fromEntries(FILTERS.map((f) => [f.key, rows.filter((r) => f.match(r.status)).length]));
  const shown = rows.filter((r) => FILTERS.find((f) => f.key === filter)!.match(r.status));
  const set = (patch: Partial<ClearanceData>) => setForm((f) => ({ ...f, ...patch }));

  return (
    <section className="ag" dir="rtl" aria-labelledby="cl-h">
      <div className="ag-card" style={{ marginBottom: 12 }}>
        <h3 id="cl-h" style={{ marginBottom: 4 }}>المخالصات المالية</h3>
        <p style={{ margin: 0, fontSize: 13, color: "#5b6880" }}>تظهر هنا تلقائيًا عند نقل المتدرب إلى مرحلة «المخالصة المالية». اختر: لا يوجد مبلغ، أو يوجد مبلغ ثم تم السداد، أو لا يحتاج مخالصة. عند الإصدار تصل المخالصة للمتدرب ليراجعها ويوقّعها، ثم تصلك نسخة موقّعة.</p>
      </div>
      {msg && <p className={`ag-note ${msg.ok ? "is-ok" : "is-bad"}`} role="status" style={{ marginBottom: 12 }}>{msg.text}</p>}
      <div className="ag-tabs" role="group" aria-label="تصفية المخالصات" style={{ marginBottom: 12 }}>
        {FILTERS.map((f) => <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label} {counts[f.key] || 0}</button>)}
      </div>
      <div className="ag-list">
        {!loaded && <div className="ag-card ag-empty">جارٍ التحميل…</div>}
        {loaded && shown.length === 0 && <div className="ag-card ag-empty">لا توجد مخالصات هنا.</div>}
        {shown.map((c) => {
          const plan = plans[c.traineeId];
          const editable = c.status === "finance" || c.status === "due";
          return (
            <article key={c.id} className="ag-card">
              <div className="ag-item">
                <div>
                  <h4>{c.trainee.name} <span className={`ag-pill ${PILL[c.status]}`}>{CLEARANCE_STATUS_LABEL[c.status]}</span></h4>
                  <p>{c.data.program}{c.supervisorName ? ` · المشرف ${c.supervisorName}` : ""}{c.docNo ? ` · ${c.docNo}` : ""}</p>
                  <p dir="ltr" style={{ textAlign: "right" }}>{c.trainee.email}{c.trainee.phone ? ` · ${c.trainee.phone}` : ""}</p>
                  {plan && <p>الخطة المالية: المدفوع {money(plan.paid)} من {money(plan.total)} ر.س{plan.total - plan.paid > 0 ? ` · المتبقي ${money(plan.total - plan.paid)} ر.س` : ""}</p>}
                  {c.status === "due" && <p style={{ color: "#9a5b00" }}>بانتظار السداد. بعده اختر «تم السداد».</p>}
                  {c.driveError && <p style={{ color: "#a61d1d" }}>تعذّر الحفظ في Google Drive؛ النسخة محفوظة في المنصة.</p>}
                </div>
                <div className="ag-actions" style={{ marginTop: 0 }}>
                  {editable && <button type="button" className="ag-btn is-primary" disabled={!!busy} onClick={() => edit(c)}>{open === c.id ? "إغلاق" : "إكمال المخالصة"}</button>}
                  {(c.status === "signing" || c.status === "signed") && <a className="ag-btn" href={`/api/finance/clearances/pdf?id=${encodeURIComponent(c.id)}`} target="_blank" rel="noreferrer">{c.status === "signed" ? "المخالصة الموقّعة" : "معاينة"}</a>}
                  {c.status === "signing" && <button type="button" className="ag-btn" disabled={!!busy} onClick={() => void post({ action: "resend", id: c.id }, c.id)}>{busy === c.id ? "جارٍ الإرسال…" : "إعادة إرسال الرابط"}</button>}
                  {c.status !== "signed" && c.status !== "not_required" && <button type="button" className="ag-btn" disabled={!!busy} onClick={() => decide(c, "none")}>لا يحتاج مخالصة</button>}
                </div>
              </div>
              {open === c.id && (
                <div className="ag-step" style={{ display: "block" }}>
                  <div className="ag-form">
                    <label>البرنامج / الخدمة<input value={form.program} maxLength={160} onChange={(e) => set({ program: e.target.value })} /></label>
                    <label>عدد الساعات<input value={form.hours} maxLength={40} placeholder="مثال: 100 ساعة إشراف" onChange={(e) => set({ hours: e.target.value })} /></label>
                    <label>الإجمالي<input value={form.total} maxLength={40} placeholder="مثال: 18,975 ر.س" onChange={(e) => set({ total: e.target.value })} /></label>
                    <label>تاريخ البدء<input type="date" value={form.start} onChange={(e) => set({ start: e.target.value })} /></label>
                    <label>تاريخ الإخلاء<input type="date" value={form.clearDate} onChange={(e) => set({ clearDate: e.target.value })} /></label>
                  </div>
                  <div className="ag-actions">
                    <button type="button" className="ag-btn is-primary" disabled={!!busy} onClick={() => decide(c, c.status === "due" ? "paid" : "nodue")}>{busy === c.id ? "جارٍ الإرسال…" : c.status === "due" ? "تم السداد: أصدر وأرسل للتوقيع" : "لا يوجد مبلغ: أصدر وأرسل للتوقيع"}</button>
                    {c.status === "finance" && <button type="button" className="ag-btn" disabled={!!busy} onClick={() => decide(c, "due")}>يوجد مبلغ مستحق</button>}
                  </div>
                </div>
              )}
              {c.log.length > 0 && (
                <ul className="ag-log">{c.log.map((l, i) => <li key={i}>{when(l.at)} · {CLEARANCE_LOG_LABEL[l.e] || l.e}{l.e === "created" ? ` · ${l.who}` : ""}</li>)}</ul>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
