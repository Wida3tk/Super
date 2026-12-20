"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  agreementEditable, agreementHeld, DEFAULT_COMMISSION, defaultPackage, isMonthly, isOverdue, LICENSES, POST_LICENSE_PACKAGES, SERVICE_LABEL, serviceTitle, LOG_LABEL, STATUS_LABEL, suggestedClientRate, supervisorHourlyRate, TIER_LABEL, totals,
  type Installment, type Offer, type OfferStatus, type ServiceType, type SupervisorTier, type TraineeLicense,
} from "@/lib/agreements/model";
import "@/styles/agreements.css";

type SupervisorOption = { id: string; name: string; email: string; credential: string; licenseNo: string; tier: SupervisorTier; inCatalog: boolean };
type Plan = { totalAmount: number; paidAmount: number; installments: Installment[]; traineeId: string | null };
type QuoteRequest = { id: string; name: string; email: string; phone: string; license: string; service: ServiceType; supervisorId: string; supervisorName: string; orderRef: string; createdByName: string; createdAt: string };
type Row = Omit<Offer, "quoteSignature" | "traineeSignature" | "supervisorSignature" | "traineeTokenHash" | "supervisorTokenHash">;

const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const when = (iso?: string) => (iso ? new Intl.DateTimeFormat("ar-SA-u-nu-latn", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : "");
const FILTERS: { key: string; label: string; match: (s: OfferStatus, overdue: boolean) => boolean }[] = [
  { key: "open", label: "قيد الإجراء", match: (s) => !["approved", "cancelled"].includes(s) },
  { key: "payment", label: "بانتظار السداد", match: (s) => s === "payment_pending" || s === "admin_review" },
  { key: "approved", label: "معتمدة", match: (s) => s === "approved" },
  { key: "overdue", label: "أقساط متأخرة", match: (s, overdue) => s === "approved" && overdue },
  { key: "cancelled", label: "ملغاة", match: (s) => s === "cancelled" },
];
/** ABAT is offered after the licence only. */
const licensesFor = (service: ServiceType) => (Object.keys(LICENSES) as TraineeLicense[]).filter((k) => service === "post_license" || k !== "ABAT");
const EMPTY = { traineeName: "", traineeEmail: "", traineePhone: "", service: "fieldwork" as ServiceType, license: "QBA" as TraineeLicense, supervisorId: "", credential: "", licenseNo: "", tier: "beginner" as SupervisorTier, hours: 100, months: 18, clientRate: 0, discount: 0 };

/** Admin and accountants: issue quotes to new trainees, follow each to payment, a stamped agreement and its instalments. */
export default function AgreementsBoard() {
  const [offers, setOffers] = useState<Row[]>([]);
  const [plans, setPlans] = useState<Record<string, Plan>>({});
  const [isAdmin, setIsAdmin] = useState(false);
  const [today, setToday] = useState("");
  const [supervisors, setSupervisors] = useState<SupervisorOption[]>([]);
  const [form, setForm] = useState(EMPTY);
  const [showForm, setShowForm] = useState(false);
  const [filter, setFilter] = useState("open");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [preview, setPreview] = useState("");
  const [requests, setRequests] = useState<QuoteRequest[]>([]);
  const [requestId, setRequestId] = useState("");
  const [editing, setEditing] = useState<Row | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/agreements", { cache: "no-store" });
    if (!res.ok) return setMsg({ ok: false, text: "تعذّر التحميل." });
    const data = await res.json();
    setOffers(data.offers);
    setSupervisors(data.supervisors);
    setPlans(data.plans || {});
    setRequests(data.quoteRequests || []);
    setIsAdmin(!!data.isAdmin);
    setToday(data.today || "");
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
  const pickLicense = (license: TraineeLicense, service: ServiceType = form.service) => {
    reprice({ license, service, ...defaultPackage(license, service) });
  };
  const pickService = (service: ServiceType) => {
    const license = licensesFor(service).includes(form.license) ? form.license : "QBA";
    pickLicense(license, service);
  };

  const pricing = { license: form.license, service: form.service, hours: Number(form.hours), months: Number(form.months), clientRate: Number(form.clientRate), discount: Number(form.discount) || 0 };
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
    setMsg({ ok: !data.warning, text: data.warning || data.message || ok });
    await load();
    return true;
  };
  const create = async () => {
    const body = editing ? { action: "edit", id: editing.id, ...form } : { action: "create", ...form, ...(requestId ? { quoteRequestId: requestId } : {}) };
    if (await post(body, "create", editing ? `عُدّل العرض وأُرسل إلى ${form.traineeEmail}.` : `أُرسل عرض السعر إلى ${form.traineeEmail}.`)) { setForm(EMPTY); setShowForm(false); setPreview(""); setRequestId(""); setEditing(null); }
  };
  /** Opens the form with an offer's current terms; saving sends the edited quote under the same number. */
  const startEdit = (o: Row) => {
    setForm({
      traineeName: o.trainee.name, traineeEmail: o.trainee.email, traineePhone: o.trainee.phone,
      service: o.pricing.service === "post_license" || o.pricing.license === "ABAT" ? "post_license" : "fieldwork", license: o.pricing.license,
      supervisorId: o.supervisor.id, credential: o.supervisor.credential, licenseNo: o.supervisor.licenseNo, tier: o.supervisor.tier,
      hours: o.pricing.hours, months: o.pricing.months, clientRate: o.pricing.clientRate, discount: o.pricing.discount || 0,
    });
    setEditing(o);
    setRequestId("");
    setPreview("");
    setShowForm(true);
    setMsg(null);
    requestAnimationFrame(() => document.getElementById("ag-new")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  /** Fills the new-quote form from a request raised after the trainee chose to continue. */
  const prepare = (r: QuoteRequest) => {
    const service: ServiceType = r.service === "post_license" ? "post_license" : "fieldwork";
    const license = (licensesFor(service).includes(r.license as TraineeLicense) ? r.license : "QBA") as TraineeLicense;
    const s = supervisors.find((x) => x.id === r.supervisorId);
    const next = {
      ...EMPTY, traineeName: r.name, traineeEmail: r.email, traineePhone: r.phone, service, license,
      ...defaultPackage(license, service),
      supervisorId: s ? s.id : "", credential: s?.credential || "", licenseNo: s?.licenseNo || "", tier: s?.tier || ("beginner" as SupervisorTier),
    };
    const rate = suggestedClientRate(next.license, supervisorHourlyRate(next.credential, next.tier));
    setForm({ ...next, clientRate: rate ?? 0 });
    setRequestId(r.id);
    setPreview("");
    setShowForm(true);
    if (!s) setMsg({ ok: false, text: "المشرف المطلوب غير متاح في القائمة؛ اختر المشرف يدويًا." });
    requestAnimationFrame(() => document.getElementById("ag-new")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  /** The quote exactly as the trainee will see it, before anything is saved or sent. */
  const openPreview = async () => {
    setBusy("preview");
    setMsg(null);
    const res = await fetch("/api/admin/agreements", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "preview", ...form }) });
    const data = await res.json().catch(() => ({}));
    setBusy("");
    if (!res.ok || !data.html) return setMsg({ ok: false, text: data.message || "تعذّرت المعاينة." });
    setPreview(data.html);
  };

  const overdue = useCallback((o: Row) => !!o.planId && (plans[o.planId]?.installments || []).some((x) => isOverdue(x, today)), [plans, today]);
  const shown = useMemo(() => offers.filter((o) => FILTERS.find((f) => f.key === filter)!.match(o.status, overdue(o))), [offers, filter, overdue]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.key, offers.filter((o) => f.match(o.status, overdue(o))).length])), [offers, overdue]);

  return (
    <div className="ag" dir="rtl">
      <div className="ag-head">
        <div>
          <h2>عروض الأسعار واتفاقيات الإشراف</h2>
          <p>للمتدربين الجدد فقط: عرض السعر، ثم توقيع المتدرب، ثم المشرف، ثم رابط السداد. تأكيد السداد يعتمد الاتفاقية بالختم، ويفتح حساب المتدرب ويرسل له دعوة التفعيل، ويبدأ جدول الأقساط. تُحفظ كل نسخة في Google Drive وتصل لبريد الأطراف و{" "}info@sulukera.com.</p>
        </div>
        <button type="button" className="ag-btn is-primary" onClick={() => { if (showForm) { setShowForm(false); setEditing(null); setForm(EMPTY); } else { setShowForm(true); setRequestId(""); setEditing(null); pickLicense(EMPTY.license); } }}>{showForm ? "إغلاق" : "عرض سعر جديد"}</button>
      </div>
      {msg && <p className={`ag-note ${msg.ok ? "is-ok" : "is-bad"}`} role="status">{msg.text}</p>}

      {requests.length > 0 && (
        <section className="ag-card ag-requests" aria-labelledby="ag-req">
          <h3 id="ag-req">طلبات بانتظار عرض السعر <span>{requests.length}</span></h3>
          <p className="ag-sub">متدربون أنهوا المقابلة الأولية ورغبوا بالاستمرار. «إعداد العرض» يعبّئ النموذج، وتبقى مراجعة السعر قبل الإرسال.</p>
          <ul>
            {requests.map((r) => (
              <li key={r.id} className={requestId === r.id ? "is-current" : ""}>
                <div>
                  <strong>{r.name}</strong>
                  <span>{r.service === "post_license" ? `${SERVICE_LABEL.post_license} · ` : ""}{r.license} · المشرف: {r.supervisorName || "غير محدد"}{r.orderRef ? ` · طلب عصارة ${r.orderRef}` : ""}</span>
                  <small>{when(r.createdAt)}{r.createdByName ? ` · فتحه ${r.createdByName}` : ""}</small>
                </div>
                <div className="ag-req-actions">
                  <button type="button" className="ag-btn is-primary" onClick={() => prepare(r)}>إعداد العرض</button>
                  <button type="button" className="ag-btn" disabled={busy === `close-${r.id}`} onClick={() => {
                    const reason = window.prompt("سبب إغلاق الطلب دون عرض سعر:");
                    if (reason !== null) void post({ action: "close_request", id: r.id, reason }, `close-${r.id}`, "أُغلق الطلب.");
                  }}>إغلاق</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {showForm && (
        <section className="ag-card" aria-labelledby="ag-new">
          <h3 id="ag-new">{editing ? `تعديل العرض ${editing.quoteNo} · ${editing.trainee.name}` : "عرض سعر جديد"}</h3>
          {editing && <p className="ag-sub">يبقى رقم العرض نفسه، ويصل المتدرب العرض المعدّل برابط جديد ويوافق عليه من جديد، والرابط القديم يتوقف.{editing.status === "trainee_signing" ? " المتدرب وافق على العرض السابق، فترجع موافقته." : ""}{editing.agreementFile ? " ملف الاتفاقية المرفوع يُحذف لأنه للشروط السابقة؛ ارفعه من جديد بعد الموافقة." : ""}</p>}
          <div className="ag-form">
            <label>اسم المتدرب<input value={form.traineeName} onChange={(e) => set({ traineeName: e.target.value })} /></label>
            <label>البريد الإلكتروني<input type="email" dir="ltr" value={form.traineeEmail} onChange={(e) => set({ traineeEmail: e.target.value })} /></label>
            <label>الجوال<input dir="ltr" inputMode="tel" value={form.traineePhone} onChange={(e) => set({ traineePhone: e.target.value })} /></label>
            <label>نوع الخدمة
              <select value={form.service} onChange={(e) => pickService(e.target.value as ServiceType)}>
                {(Object.keys(SERVICE_LABEL) as ServiceType[]).map((k) => <option key={k} value={k}>{SERVICE_LABEL[k]}</option>)}
              </select>
              {form.service === "post_license" && <small>للمرخّصين: إشراف شهري يغطي 5٪ من ساعات العمل، بباقات 1 أو 4 أو 7 ساعات.</small>}
            </label>
            <label>{form.service === "post_license" ? "رخصة المتدرب" : "الرخصة المستهدفة"}
              <select value={form.license} onChange={(e) => pickLicense(e.target.value as TraineeLicense)}>
                {licensesFor(form.service).map((k) => <option key={k} value={k}>{LICENSES[k].label}</option>)}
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
            <label>{isMonthly(pricing) ? "ساعات الإشراف شهريًا" : "ساعات الإشراف"}<input type="number" min={1} value={form.hours} onChange={(e) => set({ hours: Number(e.target.value) })} /><small>{isMonthly(pricing) ? `الباقات ${POST_LICENSE_PACKAGES.join(" أو ")} ساعات شهريًا، وتقدر تعدّلها.` : "تلقائي حسب الرخصة، وتقدر تعدّله."}</small></label>
            <label>المدة بالأشهر<input type="number" min={1} max={36} value={form.months} onChange={(e) => set({ months: Number(e.target.value) })} /><small>تلقائي حسب الرخصة، وتقدر تعدّله.</small></label>
            <label>سعر الساعة للمتدرب قبل الضريبة
              <input type="number" min={0} step="0.01" value={form.clientRate} onChange={(e) => set({ clientRate: Number(e.target.value) })} />
              <small>{form.license === "ABAT" ? "سعر ABAT الثابت 100 ر.س" : supRate ? `سعر المشرف ${supRate} + عمولة ${DEFAULT_COMMISSION * 100}٪` : "أدخل السعر يدويًا لهذه الرخصة"}{supRate || form.license === "ABAT" ? "، وتقدر تعدّله" : ""}</small>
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
            <button type="button" className="ag-btn is-primary" disabled={!!busy} onClick={openPreview}>{busy === "preview" ? "جارٍ تجهيز المعاينة…" : "معاينة قبل الإرسال"}</button>
            <span style={{ fontSize: 12.5, color: "#5b6880" }}>تشوف عرض السعر كما سيصل للمتدرب، ثم ترسله أو ترجع للتعديل.</span>
          </div>
        </section>
      )}

      {preview && (
        <div className="ag-preview" role="dialog" aria-modal="true" aria-label="معاينة عرض السعر">
          <div className="ag-preview-box">
            <div className="ag-preview-bar">
              <b>معاينة عرض السعر · {form.traineeName}</b>
              <span className="ag-actions" style={{ marginTop: 0 }}>
                <button type="button" className="ag-btn" disabled={busy === "create"} onClick={() => setPreview("")}>رجوع للتعديل</button>
                <button type="button" className="ag-btn is-primary" disabled={busy === "create"} onClick={create}>{busy === "create" ? "جارٍ الإرسال…" : editing ? `احفظ التعديل وأرسل إلى ${form.traineeEmail}` : `أرسل إلى ${form.traineeEmail}`}</button>
              </span>
            </div>
            {msg && !msg.ok && <p className="ag-note is-bad" role="status">{msg.text}</p>}
            <iframe title="عرض السعر" srcDoc={preview} sandbox="" />
          </div>
        </div>
      )}

      <div className="ag-tabs" role="group" aria-label="تصفية">
        {FILTERS.map((f) => <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>{f.label} {counts[f.key] || 0}</button>)}
      </div>

      <div className="ag-list">
        {shown.length === 0 && <div className="ag-card ag-empty">لا يوجد شيء هنا.</div>}
        {shown.map((o) => {
          const tt = totals(o.pricing);
          const pill = o.status === "approved" ? "is-done" : o.status === "cancelled" ? "is-off" : o.status === "admin_review" || o.status === "payment_pending" ? "is-act" : "";
          const plan = o.planId ? plans[o.planId] : undefined;
          return (
            <article key={o.id} className="ag-card">
              <div className="ag-item">
                <div>
                  <h4>{o.trainee.name} <span className={`ag-pill ${pill}`}>{agreementHeld(o) ? "قبل العرض، بانتظار إرسال الاتفاقية" : STATUS_LABEL[o.status]}</span></h4>
                  <p>{o.quoteNo} · {serviceTitle(o.pricing)} · المشرف {o.supervisor.name} · {money(tt.monthly)} ر.س شهريًا × {o.pricing.months} · الإجمالي {money(tt.total)} ر.س</p>
                  <p dir="ltr" style={{ textAlign: "right" }}>{o.trainee.email} · {o.trainee.phone}</p>
                  {o.driveError && <p style={{ color: "#a61d1d" }}>تعذّر الحفظ في Google Drive.</p>}
                  {o.provisionNote && <p style={{ color: "#9a5b00" }}>{o.provisionNote}</p>}
                  {o.status === "approved" && o.traineeId && isAdmin && <p><a href={`/ar/admin/trainees/${o.traineeId}`}>ملف المتدرب في المنصة</a></p>}
                </div>
                <div className="ag-actions" style={{ marginTop: 0 }}>
                  <a className="ag-btn" href={`/api/admin/agreements/pdf?id=${o.id}&kind=quote`} target="_blank" rel="noreferrer">عرض السعر</a>
                  {(o.status !== "quote_sent" || o.agreementFile) && !agreementHeld(o) && <a className="ag-btn" href={`/api/admin/agreements/pdf?id=${o.id}&kind=agreement`} target="_blank" rel="noreferrer">الاتفاقية</a>}
                  {o.status === "admin_review" && isAdmin && <button type="button" className="ag-btn is-primary" disabled={!!busy} onClick={() => confirm("اعتماد الاتفاقية بختم سلوكيرا وإرسال النسخ النهائية للمتدرب والمشرف والإدارة؟") && post({ action: "approve", id: o.id }, o.id, "اعتُمدت الاتفاقية وأُرسلت النسخ.")}>{busy === o.id ? "جارٍ الاعتماد…" : "اختم واعتمد"}</button>}
                  {!["approved", "cancelled"].includes(o.status) && !agreementHeld(o) && <button type="button" className="ag-btn" disabled={!!busy} onClick={() => post({ action: "resend", id: o.id }, o.id, "أُعيد إرسال الرابط.")}>إعادة الإرسال</button>}
                  {o.driveError && <button type="button" className="ag-btn" disabled={!!busy} onClick={() => post({ action: "retry_drive", id: o.id }, o.id, "حُفظ في Google Drive.")}>أعد الحفظ في الدرايف</button>}
                  {agreementEditable(o) && <button type="button" className="ag-btn" disabled={!!busy} onClick={() => startEdit(o)}>تعديل العرض</button>}
                  {!["approved", "cancelled"].includes(o.status) && <button type="button" className="ag-btn is-danger" disabled={!!busy} onClick={() => { const reason = prompt("سبب الإلغاء (اختياري):"); if (reason !== null) void post({ action: "cancel", id: o.id, reason }, o.id, "أُلغي العرض."); }}>إلغاء</button>}
                </div>
              </div>
              {agreementEditable(o) && <AgreementFileStep offer={o} busy={busy} post={post} setBusy={setBusy} setMsg={setMsg} reload={load} />}
              {o.status === "payment_pending" && <PaymentStep offer={o} today={today} busy={busy} post={post} />}
              {plan && <InstallmentsTable offer={o} plan={plan} today={today} busy={busy} post={post} />}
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

type Post = (body: Record<string, unknown>, label: string, ok: string) => Promise<boolean>;

/** After both signatures: send the payment link, then confirm the payment. */
function PaymentStep({ offer, today, busy, post }: { offer: Row; today: string; busy: string; post: Post }) {
  const [url, setUrl] = useState(offer.paymentLink || "");
  const [paidAt, setPaidAt] = useState(today);
  const [paidCount, setPaidCount] = useState(1);
  const [reference, setReference] = useState("");
  useEffect(() => { if (!paidAt && today) setPaidAt(today); }, [today, paidAt]);
  const t = totals(offer.pricing);
  const confirmPayment = () => {
    const text = `تأكيد سداد ${paidCount} ${paidCount === 1 ? "قسط" : "أقساط"} من ${offer.trainee.name}؟\n\nسيتم: اعتماد الاتفاقية بالختم وإرسالها، وفتح حساب المتدرب وربطه بمشرفه وإرسال دعوة التفعيل، وبدء جدول الأقساط.`;
    if (confirm(text)) void post({ action: "confirm_payment", id: offer.id, paidAt, paidCount, reference }, offer.id, "اعتُمدت الاتفاقية وفُتح حساب المتدرب.");
  };
  return (
    <div className="ag-pay">
      <div className="ag-form">
        <label>رابط السداد{offer.paymentLinkSentAt ? <small>أُرسل {when(offer.paymentLinkSentAt)}</small> : <small>يصل المتدرب بالإيميل ويظهر له في صفحة الاتفاقية. القسط الأول {money(t.monthly)} ر.س.</small>}
          <input type="url" dir="ltr" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
      </div>
      <div className="ag-actions">
        <button type="button" className="ag-btn" disabled={!!busy || !url.trim()} onClick={() => post({ action: "payment_link", id: offer.id, url: url.trim() }, offer.id, "أُرسل رابط السداد للمتدرب.")}>{offer.paymentLink ? "تحديث الرابط وإرساله" : "أرسل رابط السداد"}</button>
      </div>
      <div className="ag-form" style={{ marginTop: 12 }}>
        <label>تاريخ السداد<input type="date" max={today} value={paidAt} onChange={(e) => setPaidAt(e.target.value)} /></label>
        <label>عدد الأقساط المدفوعة<input type="number" min={1} max={offer.pricing.months} value={paidCount} onChange={(e) => setPaidCount(Number(e.target.value))} /><small>{paidCount >= offer.pricing.months ? "المبلغ كاملًا" : `${money(paidCount * t.monthly)} ر.س تقريبًا`}</small></label>
        <label>مرجع العملية (اختياري)<input dir="ltr" value={reference} onChange={(e) => setReference(e.target.value)} /></label>
      </div>
      <div className="ag-actions">
        <button type="button" className="ag-btn is-primary" disabled={!!busy || !paidAt} onClick={confirmPayment}>{busy === offer.id ? "جارٍ التأكيد…" : "تأكيد السداد واعتماد الاتفاقية"}</button>
      </div>
    </div>
  );
}

/** The agreement's monthly instalments: mark paid, undo, or send a payment link. */
function InstallmentsTable({ offer, plan, today, busy, post }: { offer: Row; plan: Plan; today: string; busy: string; post: Post }) {
  const balance = Math.max(0, Math.round((plan.totalAmount - plan.paidAmount) * 100) / 100);
  const markPaid = (x: Installment) => {
    const day = prompt(`تاريخ سداد ${x.title} (YYYY-MM-DD):`, today);
    if (day === null) return;
    const reference = prompt("مرجع العملية (اختياري):", "") ?? "";
    void post({ action: "installment_paid", id: offer.id, installmentId: x.id, paidAt: day.trim(), reference }, `${offer.id}:${x.id}`, `سُجّل سداد ${x.title}.`);
  };
  const sendLink = (x: Installment) => {
    const url = prompt(`رابط سداد ${x.title}:`, x.paymentLink || "https://");
    if (url) void post({ action: "installment_link", id: offer.id, installmentId: x.id, url: url.trim() }, `${offer.id}:${x.id}`, `أُرسل رابط سداد ${x.title} للمتدرب.`);
  };
  return (
    <details className="ag-plan">
      <summary>الأقساط: المدفوع {money(plan.paidAmount)} من {money(plan.totalAmount)} ر.س · المتبقي {money(balance)} ر.س</summary>
      <div className="ag-table" role="table" aria-label="جدول الأقساط">
        {plan.installments.map((x) => {
          const late = isOverdue(x, today);
          return (
            <div key={x.id} role="row" className={late ? "is-late" : ""}>
              <span role="cell"><b>{x.title}</b></span>
              <span role="cell">{money(x.amount)} ر.س</span>
              <span role="cell">يستحق {x.dueDate}</span>
              <span role="cell"><span className={`ag-pill ${x.status === "paid" ? "is-done" : late ? "is-late" : ""}`}>{x.status === "paid" ? `مدفوع ${x.paidAt || ""}` : late ? "متأخر" : "مستحق"}</span>{x.paymentLinkSentAt && x.status !== "paid" ? <small> · أُرسل الرابط</small> : null}</span>
              <span role="cell" className="ag-row-actions">
                {x.status !== "paid" && <button type="button" className="ag-btn is-sm" disabled={!!busy} onClick={() => markPaid(x)}>تم السداد</button>}
                {x.status !== "paid" && <button type="button" className="ag-btn is-sm" disabled={!!busy} onClick={() => sendLink(x)}>رابط سداد</button>}
                {x.status === "paid" && <button type="button" className="ag-btn is-sm" disabled={!!busy} onClick={() => confirm(`التراجع عن سداد ${x.title}؟`) && post({ action: "installment_unpaid", id: offer.id, installmentId: x.id }, `${offer.id}:${x.id}`, `أُعيد ${x.title} إلى مستحق.`)}>تراجع</button>}
              </span>
            </div>
          );
        })}
      </div>
    </details>
  );
}

/**
 * Before anyone signs: finance uploads the trainee's own agreement as a PDF, or sends the built-in template.
 * An uploaded file reaches the trainee for signing as soon as the quote is accepted.
 */
function AgreementFileStep({ offer: o, busy, post, setBusy, setMsg, reload }: {
  offer: Row; busy: string; post: Post;
  setBusy: (v: string) => void; setMsg: (m: { ok: boolean; text: string } | null) => void; reload: () => Promise<void>;
}) {
  const held = agreementHeld(o);
  const key = `file-${o.id}`;
  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") return setMsg({ ok: false, text: "ارفع الاتفاقية بصيغة PDF. من Word: ملف ← حفظ باسم ← PDF." });
    if (file.size > 4 * 1024 * 1024) return setMsg({ ok: false, text: "حجم الملف أكبر من 4MB. صدّر الـ PDF بحجم أصغر ثم ارفعه." });
    if (o.status === "trainee_signing" && !confirm(`رفع الاتفاقية وإرسالها الآن إلى ${o.trainee.name} للتوقيع؟`)) return;
    setBusy(key); setMsg(null);
    const form = new FormData(); form.set("id", o.id); form.set("file", file);
    const res = await fetch("/api/admin/agreements/file", { method: "POST", body: form });
    const data = await res.json().catch(() => ({}));
    setBusy("");
    if (!res.ok) return setMsg({ ok: false, text: data.message || "تعذّر رفع الملف." });
    setMsg({ ok: !data.warning, text: data.warning || data.message });
    await reload();
  };
  const remove = async () => {
    if (!confirm(o.status === "trainee_signing" ? "حذف ملف الاتفاقية؟ يتوقف رابط المتدرب الحالي حتى ترفع ملفًا جديدًا أو ترسل القالب." : "حذف ملف الاتفاقية المرفوع؟")) return;
    setBusy(key); setMsg(null);
    const res = await fetch(`/api/admin/agreements/file?id=${encodeURIComponent(o.id)}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    setBusy("");
    setMsg({ ok: res.ok, text: data.message || (res.ok ? "حُذف الملف." : "تعذّر الحذف.") });
    await reload();
  };
  const picker = (label: string, primary: boolean) => (
    <label className={`ag-btn ${primary ? "is-primary" : ""} ag-file`} aria-disabled={!!busy}>
      {busy === key ? "جارٍ الرفع…" : label}
      <input type="file" accept="application/pdf,.pdf" disabled={!!busy} onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
    </label>
  );
  return (
    <div className={`ag-step ${held ? "is-attention" : ""}`}>
      <div>
        <b>ملف الاتفاقية</b>
        {o.agreementFile
          ? <p>مرفوع: {o.agreementFile.name} · {(o.agreementFile.size / 1024 / 1024).toFixed(1)}MB · {when(o.agreementFile.uploadedAt)}. {o.status === "quote_sent" ? "يصل المتدرب للتوقيع بعد موافقته على العرض." : "أُرسل للمتدرب للتوقيع."}</p>
          : held
            ? <p>وافق المتدرب على العرض، والاتفاقية بانتظاركم: ارفع ملف اتفاقيته بصيغة PDF، أو أرسل اتفاقية القالب.</p>
            : <p>يمكنك رفع ملف اتفاقية خاص بهذا المتدرب بصيغة PDF بدل القالب، قبل توقيعه.</p>}
      </div>
      <div className="ag-actions" style={{ marginTop: 0 }}>
        {o.agreementFile ? <>{picker("استبدال الملف", false)}<button type="button" className="ag-btn is-danger" disabled={!!busy} onClick={() => void remove()}>حذف الملف</button></> : picker("رفع ملف الاتفاقية", held)}
        {held && !o.agreementFile && <button type="button" className="ag-btn" disabled={!!busy} onClick={() => confirm(`إرسال اتفاقية القالب إلى ${o.trainee.name} للتوقيع؟`) && post({ action: "send_template", id: o.id }, o.id, "أُرسلت الاتفاقية.")}>إرسال اتفاقية القالب</button>}
      </div>
    </div>
  );
}
