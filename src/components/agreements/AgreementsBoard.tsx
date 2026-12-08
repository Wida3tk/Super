"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DEFAULT_COMMISSION, LICENSES, LOG_LABEL, STATUS_LABEL, suggestedClientRate, supervisorHourlyRate, TIER_LABEL, totals,
  type Offer, type OfferStatus, type SupervisorTier, type TraineeLicense,
} from "@/lib/agreements/model";
import "@/styles/agreements.css";

type SupervisorOption = { id: string; name: string; email: string; credential: string; licenseNo: string; tier: SupervisorTier; inCatalog: boolean };
type Row = Omit<Offer, "quoteSignature" | "traineeSignature" | "supervisorSignature" | "traineeTokenHash" | "supervisorTokenHash">;

const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const when = (iso?: string) => (iso ? new Intl.DateTimeFormat("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : "");
const FILTERS: { key: string; label: string; match: (s: OfferStatus) => boolean }[] = [
  { key: "open", label: "قيد الإجراء", match: (s) => !["approved", "cancelled"].includes(s) },
  { key: "review", label: "بانتظار اعتمادك", match: (s) => s === "admin_review" },
  { key: "approved", label: "معتمدة", match: (s) => s === "approved" },
  { key: "cancelled", label: "ملغاة", match: (s) => s === "cancelled" },
];
const EMPTY = { traineeName: "", traineeEmail: "", traineePhone: "", license: "QBA" as TraineeLicense, supervisorId: "", credential: "", licenseNo: "", tier: "beginner" as SupervisorTier, hours: 100, months: 18, clientRate: 0, discount: 0 };

/** Admin: issue quotes to new trainees, follow each one to a stamped agreement. */
export default function AgreementsBoard() {
  const [offers, setOffers] = useState<Row[]>([]);
  const [supervisors, setSupervisors] = useState<SupervisorOption[]>([]);
  const [form, setForm] = useState(EMPTY);
  const [showForm, setShowForm] = useState(false);
  const [filter, setFilter] = useState("open");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/agreements", { cache: "no-store" });
    if (!res.ok) return setMsg({ ok: false, text: "تعذّر التحميل." });
    const data = await res.json();
    setOffers(data.offers);
    setSupervisors(data.supervisors);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));
  /** Re-derives the suggested rate whenever the supervisor, tier or licence changes. */
  const reprice = (patch: Partial<typeof EMPTY>) => {
    const next = { ...form, ...patch };
    const rate = suggestedClientRate(next.license, supervisorHourlyRate(next.credential, next.tier));
    setForm({ ...next, clientRate: rate ?? next.clientRate });
  };
  const pickSupervisor = (id: string) => {
    const s = supervisors.find((x) => x.id === id);
    reprice({ supervisorId: id, credential: s?.credential || "", licenseNo: s?.licenseNo || "", tier: s?.tier || "beginner" });
  };
  const pickLicense = (license: TraineeLicense) => {
    const l = LICENSES[license];
    reprice({ license, hours: l.supervisionHours, months: l.months });
  };

  const pricing = { license: form.license, hours: Number(form.hours), months: Number(form.months), clientRate: Number(form.clientRate), discount: Number(form.discount) || 0 };
  const t = pricing.hours > 0 && pricing.months > 0 && pricing.clientRate > 0 ? totals(pricing) : null;
  const supRate = supervisorHourlyRate(form.credential, form.tier);
  const chosen = supervisors.find((s) => s.id === form.supervisorId);

  const post = async (body: Record<string, unknown>, label: string, ok: string) => {
    setBusy(label);
    setMsg(null);
    const res = await fetch("/api/admin/agreements", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    setBusy("");
    if (!res.ok || data.success === false) return setMsg({ ok: false, text: data.message || "تعذّر تنفيذ الإجراء." }), false;
    setMsg({ ok: true, text: data.warning || ok });
    await load();
    return true;
  };
  const create = async () => {
    if (await post({ action: "create", ...form }, "create", `أُرسل عرض السعر إلى ${form.traineeEmail}.`)) { setForm(EMPTY); setShowForm(false); }
  };

  const shown = useMemo(() => offers.filter((o) => FILTERS.find((f) => f.key === filter)!.match(o.status)), [offers, filter]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.key, offers.filter((o) => f.match(o.status)).length])), [offers]);

  return (
    <div className="ag" dir="rtl">
      <div className="ag-head">
        <div>
          <h2>عروض الأسعار واتفاقيات الإشراف</h2>
          <p>للمتدربين الجدد فقط: عرض السعر، ثم توقيع المتدرب، ثم المشرف، ثم ختمك واعتمادك. تُحفظ كل نسخة في Google Drive وتصل لبريد الأطراف و{" "}info@sulukera.com.</p>
        </div>
        <button type="button" className="ag-btn is-primary" onClick={() => { setShowForm((v) => !v); if (!showForm) pickLicense(form.license); }}>{showForm ? "إغلاق" : "عرض سعر جديد"}</button>
      </div>
      {msg && <p className={`ag-note ${msg.ok ? "is-ok" : "is-bad"}`} role="status">{msg.text}</p>}

      {showForm && (
        <section className="ag-card" aria-labelledby="ag-new">
          <h3 id="ag-new">عرض سعر جديد</h3>
          <div className="ag-form">
            <label>اسم المتدرب<input value={form.traineeName} onChange={(e) => set({ traineeName: e.target.value })} /></label>
            <label>البريد الإلكتروني<input type="email" dir="ltr" value={form.traineeEmail} onChange={(e) => set({ traineeEmail: e.target.value })} /></label>
            <label>الجوال<input dir="ltr" inputMode="tel" value={form.traineePhone} onChange={(e) => set({ traineePhone: e.target.value })} /></label>
            <label>الرخصة المستهدفة
              <select value={form.license} onChange={(e) => pickLicense(e.target.value as TraineeLicense)}>
                {(Object.keys(LICENSES) as TraineeLicense[]).map((k) => <option key={k} value={k}>{LICENSES[k].label}</option>)}
              </select>
            </label>
            <label>المشرف
              <select value={form.supervisorId} onChange={(e) => pickSupervisor(e.target.value)}>
                <option value="">اختر المشرف</option>
                {supervisors.map((s) => <option key={s.id} value={s.id}>{s.name}{s.credential ? ` (${s.credential})` : ""}</option>)}
              </select>
              {chosen && !chosen.inCatalog && <small>هذا المشرف غير موجود في ملف الأسعار: تأكد من الرخصة والخبرة والسعر.</small>}
            </label>
            <label>رخصة المشرف<input dir="ltr" value={form.credential} onChange={(e) => reprice({ credential: e.target.value })} /></label>
            <label>رقم رخصة المشرف<input dir="ltr" value={form.licenseNo} onChange={(e) => set({ licenseNo: e.target.value })} />{chosen && !form.licenseNo && <small>ناقص في ملف الأسعار، أدخله قبل الإرسال.</small>}</label>
            <label>خبرة المشرف
              <select value={form.tier} onChange={(e) => reprice({ tier: e.target.value as SupervisorTier })}>
                {(Object.keys(TIER_LABEL) as SupervisorTier[]).map((k) => <option key={k} value={k}>{TIER_LABEL[k]}</option>)}
              </select>
            </label>
            <label>{LICENSES[form.license].perMonth ? "ساعات الإشراف شهريًا" : "ساعات الإشراف"}<input type="number" min={1} value={form.hours} onChange={(e) => set({ hours: Number(e.target.value) })} /></label>
            <label>المدة بالأشهر<input type="number" min={1} max={36} value={form.months} onChange={(e) => set({ months: Number(e.target.value) })} /></label>
            <label>سعر الساعة للمتدرب قبل الضريبة
              <input type="number" min={0} step="0.01" value={form.clientRate} onChange={(e) => set({ clientRate: Number(e.target.value) })} />
              <small>{form.license === "ABAT" ? "سعر ABAT الثابت 100 ر.س" : supRate ? `سعر المشرف ${supRate} + عمولة ${DEFAULT_COMMISSION * 100}٪` : "أدخل السعر يدويًا لهذه الرخصة"}</small>
            </label>
            <label>خصم (ر.س، اختياري)<input type="number" min={0} value={form.discount} onChange={(e) => set({ discount: Number(e.target.value) })} /></label>
          </div>
          {t && (
            <div className="ag-sum" aria-live="polite">
              <div><span>المبلغ قبل الضريبة</span><b>{money(t.subtotal)}</b></div>
              <div><span>الضريبة 15٪</span><b>{money(t.vat)}</b></div>
              <div><span>الإجمالي</span><b>{money(t.total)}</b></div>
              <div><span>القسط الشهري</span><b>{money(t.monthly)}</b></div>
            </div>
          )}
          <div className="ag-actions">
            <button type="button" className="ag-btn is-primary" disabled={busy === "create"} onClick={create}>{busy === "create" ? "جارٍ الإرسال…" : "أرسل عرض السعر للمتدرب"}</button>
            <span style={{ fontSize: 12.5, color: "#5b6880" }}>يصل المتدرب رابط يوافق فيه على العرض ويوقّع الاتفاقية بدون حساب.</span>
          </div>
        </section>
      )}

      <div className="ag-tabs" role="group" aria-label="تصفية">
        {FILTERS.map((f) => <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label} {counts[f.key] || 0}</button>)}
      </div>

      <div className="ag-list">
        {shown.length === 0 && <div className="ag-card ag-empty">لا يوجد شيء هنا.</div>}
        {shown.map((o) => {
          const tt = totals(o.pricing);
          const pill = o.status === "approved" ? "is-done" : o.status === "cancelled" ? "is-off" : o.status === "admin_review" ? "is-act" : "";
          return (
            <article key={o.id} className="ag-card">
              <div className="ag-item">
                <div>
                  <h4>{o.trainee.name} <span className={`ag-pill ${pill}`}>{STATUS_LABEL[o.status]}</span></h4>
                  <p>{o.quoteNo} · {LICENSES[o.pricing.license].label} · المشرف {o.supervisor.name} · {money(tt.monthly)} ر.س شهريًا × {o.pricing.months} · الإجمالي {money(tt.total)} ر.س</p>
                  <p dir="ltr" style={{ textAlign: "right" }}>{o.trainee.email} · {o.trainee.phone}</p>
                  {o.driveError && <p style={{ color: "#a61d1d" }}>تعذّر الحفظ في Google Drive.</p>}
                </div>
                <div className="ag-actions" style={{ marginTop: 0 }}>
                  <a className="ag-btn" href={`/api/admin/agreements/pdf?id=${o.id}&kind=quote`} target="_blank" rel="noreferrer">عرض السعر</a>
                  {o.status !== "quote_sent" && <a className="ag-btn" href={`/api/admin/agreements/pdf?id=${o.id}&kind=agreement`} target="_blank" rel="noreferrer">الاتفاقية</a>}
                  {o.status === "admin_review" && <button type="button" className="ag-btn is-primary" disabled={!!busy} onClick={() => confirm("اعتماد الاتفاقية بختم سلوكيرا وإرسال النسخ النهائية للمتدرب والمشرف والإدارة؟") && post({ action: "approve", id: o.id }, o.id, "اعتُمدت الاتفاقية وأُرسلت النسخ.")}>{busy === o.id ? "جارٍ الاعتماد…" : "اختم واعتمد"}</button>}
                  {!["approved", "cancelled"].includes(o.status) && <button type="button" className="ag-btn" disabled={!!busy} onClick={() => post({ action: "resend", id: o.id }, o.id, "أُعيد إرسال الرابط.")}>إعادة الإرسال</button>}
                  {o.driveError && <button type="button" className="ag-btn" disabled={!!busy} onClick={() => post({ action: "retry_drive", id: o.id }, o.id, "حُفظ في Google Drive.")}>أعد الحفظ في الدرايف</button>}
                  {!["approved", "cancelled"].includes(o.status) && <button type="button" className="ag-btn is-danger" disabled={!!busy} onClick={() => { const reason = prompt("سبب الإلغاء (اختياري):"); if (reason !== null) void post({ action: "cancel", id: o.id, reason }, o.id, "أُلغي العرض."); }}>إلغاء</button>}
                </div>
              </div>
              <ul className="ag-log">
                {o.log.filter((l) => !l.e.endsWith("_viewed") || o.status !== "approved").slice(-4).map((l, i) => <li key={i}>{when(l.at)}: {LOG_LABEL[l.e] || l.e} ({l.who})</li>)}
              </ul>
            </article>
          );
        })}
      </div>
    </div>
  );
}
