"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { assistantFetch } from "@/lib/auth/assistantClient";
import SupervisorHoursUpdate from "./SupervisorHoursUpdate";
import LogoutButton from "@/components/LogoutButton";
import AssistantIntake, { isLate, type IntakeRow } from "./AssistantIntake";
import AssistantCompetency, { type CompetencyRow } from "./AssistantCompetency";
import { ChatInbox, useUnreadMessages } from "@/components/messages/Chat";
import { LIFECYCLE_STAGES, resolveLifecycleStage } from "@/lib/lifecycle/stages";
import { postLicenseTag } from "@/lib/postLicense";

type Tab = "requests" | "chats" | "trainees" | "competency" | "tools";
type Trainee = { id: string; name: string; email: string; phone: string; license: string; serviceType?: string; status: string; lifecycleStage: string; currentSupervisorId: string };
type Supervisor = { id: string; name: string; email: string };
type Account = { exists: boolean; lastSignIn: string; created: string; status: string; invitedAt: string; resetSentAt: string; inviteExpiresAt: string };
type Detail = {
  trainee: Trainee; account: Account;
  documents: { id: string; title: string; status: string; canDownload: boolean }[];
  requests: { id: string; action: string; status: string; proposal: string; note: string; resolution?: string }[];
  bookings: { id: string; date: string; time: string; status: string }[];
  learnerRequests: { id: string; type: string; status: string }[];
};

const TABS: { key: Tab; label: string; icon: string }[] = [
  { key: "requests", label: "طلبات المقابلات", icon: "📋" },
  { key: "chats", label: "المحادثات", icon: "💬" },
  { key: "trainees", label: "المتدربون", icon: "👥" },
  { key: "competency", label: "تقييم الكفاءة", icon: "🎯" },
  { key: "tools", label: "أدوات", icon: "🧰" },
];
const requestNames: Record<string, string> = { assign_supervisor: "تغيير أو إسناد المشرف", change_status: "تغيير حالة المتدرب", update_identity: "تعديل الاسم أو البريد", follow_up: "متابعة طلب أو مستند ناقص" };
const STATUS_AR: Record<string, string> = { pending: "قيد المراجعة", approved: "معتمد", rejected: "مرفوض", done: "منفّذ", confirmed: "مؤكد", cancelled: "ملغى", completed: "تم", closed: "مغلق", uploaded: "مرفوع", pending_review: "بانتظار المراجعة" };
const stageOf = (key: string) => LIFECYCLE_STAGES.find((s) => s.key === key);
const stageKey = (t: Trainee) => String(resolveLifecycleStage(t) || "");
const day = (iso: string) => (iso ? new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : "");
const initial = (name: string) => name.trim().replace(/^(د\.|أ\.)\s*/, "").charAt(0) || "؟";
const hue = (id: string) => [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
const greeting = () => (Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Riyadh", hour: "numeric", hourCycle: "h23" }).format(new Date())) < 12 ? "صباح الخير" : "مساء الخير");

export default function AssistantWorkspace({ name }: { name: string }) {
  const [tab, setTab] = useState<Tab>("requests");
  const [trainees, setTrainees] = useState<Trainee[]>([]), [supervisors, setSupervisors] = useState<Supervisor[]>([]);
  const [cursor, setCursor] = useState<{ after: string | null; createdAfter: string | null } | null>(null);
  const [intakes, setIntakes] = useState<IntakeRow[]>([]);
  const [candidates, setCandidates] = useState<CompetencyRow[]>([]);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [unread, setUnread] = useUnreadMessages("assistant", tab !== "chats");

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("tab") as Tab | null;
    if (fromUrl && TABS.some((t) => t.key === fromUrl)) setTab(fromUrl);
  }, []);
  useEffect(() => { window.history.replaceState(null, "", `${window.location.pathname}${tab === "requests" ? "" : `?tab=${tab}`}`); }, [tab]);
  // Keep the active tab in view on narrow screens, where the tab bar scrolls sideways.
  useEffect(() => { document.querySelector(".aw-tabs .is-on")?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [tab]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 6000); return () => clearTimeout(t); }, [toast]);

  const load = useCallback(async (more = false) => {
    const query = more && cursor ? `?after=${encodeURIComponent(cursor.after || "")}&createdAfter=${encodeURIComponent(cursor.createdAfter || "")}&assignedDone=${cursor.after ? "0" : "1"}&createdDone=${cursor.createdAfter ? "0" : "1"}` : "";
    const data = await assistantFetch(`/api/assistant${query}`);
    setTrainees((old) => (more ? [...new Map([...old, ...data.trainees].map((row: Trainee) => [row.id, row])).values()] : data.trainees));
    setSupervisors(data.supervisors); setCursor({ after: data.after, createdAfter: data.createdAfter });
  }, [cursor]);
  useEffect(() => {
    let active = true;
    void assistantFetch("/api/assistant").then((data) => {
      if (!active) return;
      setTrainees(data.trainees); setSupervisors(data.supervisors); setCursor({ after: data.after, createdAfter: data.createdAfter });
    }).catch((error) => active && setToast({ ok: false, text: error.message }));
    return () => { active = false; };
  }, []);

  const run = useCallback(async (callback: () => Promise<string | void>) => {
    setBusy(true);
    try { const text = await callback(); if (text) setToast({ ok: true, text }); }
    catch (error) { setToast({ ok: false, text: error instanceof Error ? error.message : "تعذر الاتصال" }); }
    finally { setBusy(false); }
  }, []);

  const open = intakes.filter((r) => r.open);
  const unlinked = candidates.filter((r) => !r.evaluatorId).length;
  const kpis = [
    { label: "طلبات مفتوحة", value: open.length, tone: "blue", go: "requests" as Tab },
    { label: "بانتظار عرض السعر", value: open.filter((r) => r.status === "awaiting_quote").length, tone: "amber", go: "requests" as Tab },
    { label: "طلبات متأخرة", value: open.filter(isLate).length, tone: "violet", go: "requests" as Tab },
    { label: "تقييم كفاءة بانتظار مقيّم", value: unlinked, tone: "rose", go: "competency" as Tab },
    { label: "رسائل غير مقروءة", value: unread, tone: "teal", go: "chats" as Tab },
  ];

  return (
    <main className="aw" dir="rtl">
      <header className="aw-hero">
        <div className="aw-hero-top">
          <div className="aw-brand">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.svg" alt="سلوكيرا" />
            <span>المتابعة الإدارية</span>
          </div>
          <LogoutButton />
        </div>
        <h1>{greeting()}، {name}</h1>
        <p>تابع طلبات المقابلات، وأسند متدربي تقييم الكفاءة، ورد على المتدربين باسم المرشد الأكاديمي، من مكان واحد.</p>
        <div className="aw-kpis">
          {kpis.map((k) => (
            <button key={k.label} type="button" className={`aw-kpi is-${k.tone}`} onClick={() => setTab(k.go)}>
              <b>{k.value}</b><span>{k.label}</span>
            </button>
          ))}
        </div>
      </header>

      <nav className="aw-tabs" aria-label="أقسام المتابعة">
        {TABS.map((t) => (
          <button key={t.key} type="button" aria-current={tab === t.key ? "page" : undefined} className={tab === t.key ? "is-on" : ""} onClick={() => setTab(t.key)}>
            <span aria-hidden="true">{t.icon}</span>{t.label}
            {t.key === "chats" && unread > 0 && <em>{unread}</em>}
            {t.key === "requests" && open.length > 0 && <em className="is-soft">{open.length}</em>}
            {t.key === "competency" && unlinked > 0 && <em className="is-soft">{unlinked}</em>}
          </button>
        ))}
      </nav>

      {toast && <p role="status" className={`aw-toast ${toast.ok ? "is-ok" : "is-bad"}`}>{toast.text}<button type="button" aria-label="إغلاق" onClick={() => setToast(null)}>×</button></p>}

      <div className="aw-body">
        <div hidden={tab !== "requests"}><AssistantIntake supervisors={supervisors} onRows={setIntakes} onChanged={() => void load().catch(() => undefined)} /></div>
        {tab === "chats" && (
          <section className="aw-card aw-chat" aria-label="محادثات المتدربين">
            <ChatInbox as="assistant" onUnread={setUnread} emptyHint="لا محادثات من متدربين ضمن نطاقك بعد." />
            <p className="aw-foot">تظهر ردودك للمتدرب باسم «المرشد الأكاديمي».</p>
          </section>
        )}
        <div hidden={tab !== "competency"}><AssistantCompetency onRows={setCandidates} /></div>
        {tab === "trainees" && <TraineesPane trainees={trainees} supervisors={supervisors} cursor={cursor} busy={busy} run={run} load={load} />}
        {tab === "tools" && <ToolsPane supervisors={supervisors} busy={busy} />}
      </div>
    </main>
  );
}

function TraineesPane({ trainees, supervisors, cursor, busy, run, load }: {
  trainees: Trainee[]; supervisors: Supervisor[]; cursor: { after: string | null; createdAfter: string | null } | null; busy: boolean;
  run: (cb: () => Promise<string | void>) => Promise<void>; load: (more?: boolean) => Promise<void>;
}) {
  const [search, setSearch] = useState(""), [stage, setStage] = useState("");
  const [selected, setSelected] = useState(""), [detail, setDetail] = useState<Detail | null>(null), [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const ticket = useRef(0);
  const supName = useMemo(() => new Map(supervisors.map((s) => [s.id, s.name])), [supervisors]);
  const shown = trainees.filter((t) => (!stage || stageKey(t) === stage) && `${t.name} ${t.email} ${t.phone}`.toLowerCase().includes(search.trim().toLowerCase()));
  const stages = [...new Set(trainees.map(stageKey).filter(Boolean))];

  const open = useCallback(async (id: string) => {
    const mine = ++ticket.current; setSelected(id); setDetail(null); setLoading(true); setAdding(false);
    try { const data = await assistantFetch(`/api/assistant?traineeId=${encodeURIComponent(id)}`); if (mine === ticket.current) setDetail(data); }
    finally { if (mine === ticket.current) setLoading(false); }
  }, []);

  return (
    <div className={`aw-split ${selected || adding ? "has-detail" : ""}`}>
      <section className="aw-card aw-list" aria-label="قائمة المتدربين">
        <div className="aw-list-head">
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ابحث بالاسم أو البريد أو الجوال" aria-label="بحث" />
          <select value={stage} onChange={(e) => setStage(e.target.value)} aria-label="المرحلة">
            <option value="">كل المراحل</option>
            {stages.map((s) => <option key={s} value={s}>{stageOf(s)?.short || s}</option>)}
          </select>
          <button type="button" className="aw-btn is-primary" onClick={() => { setAdding(true); setSelected(""); setDetail(null); }}>+ متدرب</button>
        </div>
        <p className="aw-count">{shown.length} من {trainees.length}</p>
        <ul>
          {shown.map((t) => (
            <li key={t.id}>
              <button type="button" className={selected === t.id ? "is-on" : ""} onClick={() => void open(t.id).catch(() => undefined)}>
                <span className="aw-avatar" style={{ ["--h" as string]: hue(t.id) }}>{initial(t.name)}</span>
                <span className="aw-li-main"><b>{t.name}</b><small>{t.currentSupervisorId ? supName.get(t.currentSupervisorId) || "مشرف" : "بدون مشرف"}</small></span>
                <span className="aw-stage" style={{ ["--c" as string]: stageOf(stageKey(t))?.color || "#64748b" }}>{stageOf(stageKey(t))?.short || "—"}</span>
              </button>
            </li>
          ))}
          {!shown.length && <li className="aw-empty">لا نتائج.</li>}
        </ul>
        {(cursor?.after || cursor?.createdAfter) && <button type="button" className="aw-btn aw-more" disabled={busy} onClick={() => void run(async () => { await load(true); })}>تحميل المزيد</button>}
      </section>

      <section className="aw-card aw-detail" aria-live="polite">
        {(selected || adding) && <button type="button" className="aw-back" onClick={() => { setSelected(""); setAdding(false); }}>→ القائمة</button>}
        {adding ? <AddTrainee supervisors={supervisors} busy={busy} run={run} onDone={async (id) => { await load(); await open(id); }} />
          : !selected ? <div className="aw-placeholder"><span>👈</span><p>اختر متدربًا من القائمة لعرض ملفه وحسابه وطلباته.</p></div>
          : loading || !detail ? <div className="aw-placeholder"><p>جارٍ تحميل الملف…</p></div>
          : <Profile detail={detail} supName={supName} supervisors={supervisors} busy={busy} run={run} reload={() => open(selected)} reloadList={() => load()} />}
      </section>
    </div>
  );
}

function AccountCard({ id, account, busy, run, reload }: { id: string; account: Account; busy: boolean; run: (cb: () => Promise<string | void>) => Promise<void>; reload: () => Promise<void> }) {
  const state = !account.exists ? { tone: "warn", title: "لم يُفعَّل الحساب بعد", hint: account.invitedAt ? `أُرسلت دعوة في ${day(account.invitedAt)}` : "لم تُرسل دعوة تفعيل" }
    : !account.lastSignIn ? { tone: "info", title: "دُعي ولم يسجّل الدخول بعد", hint: account.invitedAt ? `آخر دعوة ${day(account.invitedAt)}` : "" }
    : { tone: "ok", title: "الحساب مفعّل", hint: `آخر دخول ${day(account.lastSignIn)}` };
  const send = (action: "invite" | "reset", question: string) => {
    if (!confirm(question)) return;
    void run(async () => { const out = await assistantFetch("/api/assistant", { action, traineeId: id }); await reload(); return out.message; });
  };
  return (
    <div className={`aw-account is-${state.tone}`}>
      <div><b>{state.title}</b><small>{state.hint}{account.resetSentAt ? ` · آخر رابط كلمة مرور ${day(account.resetSentAt)}` : ""}</small></div>
      <div className="aw-actions">
        <button type="button" className={`aw-btn ${account.lastSignIn ? "" : "is-primary"}`} disabled={busy} onClick={() => send("invite", "إرسال بريد تفعيل الحساب للمتدرب؟")}>{account.invitedAt || account.exists ? "إعادة إرسال التفعيل" : "إرسال بريد التفعيل"}</button>
        <button type="button" className={`aw-btn ${account.lastSignIn ? "is-primary" : ""}`} disabled={busy || !account.exists} title={account.exists ? "" : "يحتاج حساب دخول أولًا"} onClick={() => send("reset", "إرسال رابط تعيين كلمة مرور جديدة للمتدرب؟")}>رابط كلمة مرور جديدة</button>
      </div>
      <p className="aw-foot">يختار المتدرب كلمة المرور بنفسه من الرابط؛ لا تظهر لك ولا تُرسل في المحادثة.</p>
    </div>
  );
}

function Profile({ detail, supName, supervisors, busy, run, reload, reloadList }: {
  detail: Detail; supName: Map<string, string>; supervisors: Supervisor[]; busy: boolean;
  run: (cb: () => Promise<string | void>) => Promise<void>; reload: () => Promise<void>; reloadList: () => Promise<void>;
}) {
  const t = detail.trainee;
  const [phone, setPhone] = useState(t.phone);
  const [requestType, setRequestType] = useState("follow_up"), [proposal, setProposal] = useState(""), [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null), [title, setTitle] = useState("");
  const [section, setSection] = useState<"overview" | "request" | "files" | "history">("overview");
  const stage = stageOf(stageKey(t));
  return (
    <div className="aw-profile">
      <div className="aw-profile-head">
        <span className="aw-avatar is-lg" style={{ ["--h" as string]: hue(t.id) }}>{initial(t.name)}</span>
        <div>
          <h2>{t.name}</h2>
          <p><span dir="ltr">{t.email}</span> · <span dir="ltr">{t.phone}</span></p>
          <div className="aw-chips">
            <span className="aw-chip">{t.serviceType === "post_license" ? postLicenseTag(t.license) : t.license || "—"}</span>
            {stage && <span className="aw-stage" style={{ ["--c" as string]: stage.color }}>{stage.short}</span>}
            <span className="aw-chip">{t.currentSupervisorId ? `المشرف: ${supName.get(t.currentSupervisorId) || "—"}` : "بدون مشرف"}</span>
          </div>
        </div>
      </div>
      <nav className="aw-subtabs" aria-label="أقسام الملف">
        {([["overview", "الحساب والتواصل"], ["request", "طلب للإدارة"], ["files", `المستندات ${detail.documents.length || ""}`], ["history", "المواعيد والسجل"]] as const).map(([k, label]) => (
          <button key={k} type="button" className={section === k ? "is-on" : ""} onClick={() => setSection(k)}>{label}</button>
        ))}
      </nav>

      {section === "overview" && <>
        <AccountCard id={t.id} account={detail.account} busy={busy} run={run} reload={reload} />
        <div className="aw-field-row">
          <label>رقم الجوال<input dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
          <button type="button" className="aw-btn" disabled={busy || phone === t.phone} onClick={() => void run(async () => { await assistantFetch("/api/assistant", { action: "phone", traineeId: t.id, phone }); await reload(); await reloadList(); return "تم تحديث الجوال وتوثيق التعديل."; })}>حفظ الجوال</button>
        </div>
      </>}

      {section === "request" && (
        <form className="aw-form" onSubmit={(e) => { e.preventDefault(); void run(async () => { await assistantFetch("/api/assistant", { action: "request", traineeId: t.id, requestType, proposal, note }); setProposal(""); setNote(""); await reload(); return "أُرسل الطلب للإدارة؛ لم يتغير الملف."; }); }}>
          <p className="aw-foot">تغييرات الهوية والإسناد والحالة تُرفع للإدارة لاعتمادها.</p>
          <label>نوع الطلب<select value={requestType} onChange={(e) => { setRequestType(e.target.value); setProposal(""); }}>{Object.entries(requestNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label>التعديل المطلوب{requestType === "assign_supervisor"
            ? <select required value={proposal} onChange={(e) => setProposal(e.target.value)}><option value="">اختيار المشرف</option>{supervisors.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
            : <input required maxLength={500} value={proposal} onChange={(e) => setProposal(e.target.value)} />}</label>
          <label>السبب أو التفاصيل<textarea required maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <button className="aw-btn is-primary" disabled={busy || !proposal.trim() || !note.trim()}>إرسال الطلب</button>
          {detail.requests.length > 0 && <ul className="aw-timeline">{detail.requests.map((r) => <li key={r.id}><b>{requestNames[r.action] || r.action}</b><span>{r.proposal}</span><em className={`aw-pill is-${r.status}`}>{STATUS_AR[r.status] || r.status}</em>{r.resolution && <small>قرار الإدارة: {r.resolution}</small>}</li>)}</ul>}
        </form>
      )}

      {section === "files" && (
        <div className="aw-form">
          <div className="aw-upload">
            <label>عنوان المستند<input maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="مثل: خطاب موافقة جهة العمل" /></label>
            <label className="aw-drop">{file ? file.name : "اختر ملف PDF أو صورة أو Word"}<input type="file" accept=".pdf,.png,.jpg,.jpeg,.docx" disabled={busy} onChange={(e) => setFile(e.target.files?.[0] || null)} /></label>
            <button type="button" className="aw-btn is-primary" disabled={busy || !file || !title.trim()} onClick={() => void run(async () => { if (!file) return; const upload = new FormData(); upload.set("traineeId", t.id); upload.set("title", title); upload.set("file", file); await assistantFetch("/api/assistant/files", upload); setFile(null); setTitle(""); await reload(); return "رُفع المستند بانتظار مراجعة الإدارة."; })}>رفع للمراجعة</button>
          </div>
          <ul className="aw-files">{detail.documents.map((d) => <li key={d.id}><span>📄</span><b>{d.title}</b><em className="aw-pill">{STATUS_AR[d.status] || d.status || "—"}</em>{d.canDownload && <a href={`/api/assistant/files?traineeId=${encodeURIComponent(t.id)}&documentId=${encodeURIComponent(d.id)}`} target="_blank" rel="noreferrer">تنزيل</a>}</li>)}
            {!detail.documents.length && <li className="aw-empty">لا مستندات.</li>}</ul>
        </div>
      )}

      {section === "history" && (
        <div className="aw-history">
          <h3>المواعيد</h3>
          <ul className="aw-timeline">{detail.bookings.map((b) => <li key={b.id}><b>{b.date}</b><span>{b.time}</span><em className={`aw-pill is-${b.status}`}>{STATUS_AR[b.status] || b.status}</em></li>)}{!detail.bookings.length && <li className="aw-empty">لا مواعيد.</li>}</ul>
          <h3>طلبات المتدرب</h3>
          <ul className="aw-timeline">{detail.learnerRequests.map((r) => <li key={r.id}><b>{r.type}</b><em className={`aw-pill is-${r.status}`}>{STATUS_AR[r.status] || r.status}</em></li>)}{!detail.learnerRequests.length && <li className="aw-empty">لا طلبات.</li>}</ul>
        </div>
      )}
    </div>
  );
}

function AddTrainee({ supervisors, busy, run, onDone }: { supervisors: Supervisor[]; busy: boolean; run: (cb: () => Promise<string | void>) => Promise<void>; onDone: (id: string) => Promise<void> }) {
  const [form, setForm] = useState({ name: "", email: "", phone: "", license: "QASP-S", supervisorId: "" });
  return (
    <form className="aw-form" onSubmit={(e) => { e.preventDefault(); void run(async () => { const out = await assistantFetch("/api/assistant", { action: "create", ...form }); await onDone(out.id); return "أُضيف المتدرب، وأُرسل طلب الإسناد للإدارة."; }); }}>
      <h2>إضافة متدرب</h2>
      <p className="aw-foot">للمتدربين القادمين بطلب مقابلة مدفوع استخدم «طلب مقابلة جديد» في تبويب الطلبات.</p>
      <div className="aw-grid">
        <label>الاسم<input required maxLength={200} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label>البريد<input required type="email" dir="ltr" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
        <label>الجوال<input required dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
        <label>المسار<select value={form.license} onChange={(e) => setForm({ ...form, license: e.target.value })}><option>QASP-S</option><option>QBA</option></select></label>
        <label>المشرف المطلوب للإسناد<select required value={form.supervisorId} onChange={(e) => setForm({ ...form, supervisorId: e.target.value })}><option value="">اختيار المشرف</option>{supervisors.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      </div>
      <button className="aw-btn is-primary" disabled={busy}>إضافة وطلب الإسناد</button>
    </form>
  );
}

function ToolsPane({ supervisors, busy }: { supervisors: Supervisor[]; busy: boolean }) {
  const [preview, setPreview] = useState<Supervisor | null>(null);
  return (
    <section className="aw-card">
      <h2 className="aw-h2">معاينة ملف ساعات مشرف</h2>
      <p className="aw-foot">فحص الملف فقط قبل إرساله للإدارة؛ لا يُحفظ أو يُعتمد شيء من هنا.</p>
      <div className="aw-sup-grid">{supervisors.map((s) => (
        <button key={s.id} type="button" disabled={busy} onClick={() => setPreview(s)}>
          <span className="aw-avatar" style={{ ["--h" as string]: hue(s.id) }}>{initial(s.name)}</span><b>{s.name}</b><small>معاينة ملف</small>
        </button>
      ))}</div>
      {preview && <SupervisorHoursUpdate supervisor={preview} previewOnly onClose={() => setPreview(null)} />}
    </section>
  );
}
