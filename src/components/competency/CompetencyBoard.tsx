"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import UiIcon from "@/components/ui/UiIcon";
import {
  MAX_INTERVIEWS, STAGES, attemptsLabel, secondSignDay, signatureDay, TRACK_LABEL, alertsOf, boardStage, credentialValid, daysLeft, deadlineOf, interviewsUsed,
  isExpired, reachedInterview, readiness, skillList, type Alert, type Assessment, type Stage,
} from "@/lib/competency/model";
import "@/styles/competency.css";

export interface BoardEvaluator { id: string; name: string; email: string; active: boolean; evaluator: boolean; clinical: boolean; credential: string; number: string; expiresAt: string }

const ALERT_LABEL: Record<Alert, string> = {
  link: "بانتظار الربط بمقيّم", late_review: "مراجعة متأخرة", deadline_soon: "المهلة تقترب", expired: "انتهت المهلة",
  awaiting_evaluator_sign: "بانتظار توقيع المقيّم", awaiting_clinical: "جاري التوقيع من المشرف", ready_to_send: "أنهوا التقييم وبانتظار الإرسال",
};
const ERRORS: Record<string, string> = {
  INVALID_INPUT: "تحققي من الاسم والبريد وتاريخ الدفع (لا يكون في المستقبل).",
  ALREADY_OPEN: "لهذا البريد تقييم مفتوح بالفعل.",
  EMAIL_IS_SUPERVISOR: "هذا البريد لحساب مشرف.",
  NOT_AN_EVALUATOR: "هذا المشرف ليس لديه صلاحية تقييم الكفاءة.",
  DRIVE_FAILED: "تعذّر تجهيز مجلد الدرايف. حاولي مجددًا بعد قليل.",
  HAS_OPEN_ASSESSMENTS: "لديه تقييمات مفتوحة. انقليها لمقيّم آخر أولًا.",
  INVALID_DATE: "تاريخ الدفع غير صحيح.",
  WRONG_STAGE: "تغيّرت مرحلة المتدرب. حدّثي الصفحة.",
  NOT_SIGNED: "النموذج غير مكتمل التواقيع.",
  NAME_EN_REQUIRED: "الاسم بحروف إنجليزية كما في الجواز.",
  NOTE_REQUIRED: "اكتبي ما يحتاج تصحيحًا.",
  GUIDE_MISSING: "دليل التسجيل غير مرفوع، فتوقف الإرسال.",
  EMAIL_FAILED: "لم يُرسل البريد، وبقيت الحالة بانتظار الإرسال. حاولي بعد قليل.",
  NOT_RENEWABLE: "لا يحتاج تجديدًا: اجتاز وبانتظار التوقيع أو اكتمل.",
};
const err = (code?: string) => (code && ERRORS[code]) || "تعذّر الحفظ. حاولي مجددًا.";
const dayLabel = (n: number) => (n < 0 ? `انتهت قبل ${-n} يوم` : n === 0 ? "آخر يوم" : `متبقي ${n} يومًا`);
const monthOf = (d: string) => d.slice(0, 7);
const prevMonth = (m: string) => { const [y, mo] = m.split("-").map(Number); return new Date(Date.UTC(y, mo - 2, 1)).toISOString().slice(0, 7); };

async function call(method: "POST" | "PATCH", body: Record<string, unknown>) {
  const res = await fetch("/api/admin/competency", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

export interface DriveState { ok: boolean; account: string; name: string; problem: string }
const DRIVE_PROBLEM: Record<string, string> = {
  NOT_MEMBER: "حساب المنصة ليس عضوًا في المساحة المشتركة «تقييم الكفاءة».",
  ROLE: "حساب المنصة عضو، لكن صلاحيته أقل من «مدير المحتوى»، فلا يستطيع الحذف أو المشاركة.",
  AUTH: "مفتاح حساب المنصة غير صالح.",
  TIMEOUT: "لم يرد الدرايف في الوقت المحدد. حدّثي الصفحة بعد قليل.",
  ERROR: "تعذّر الاتصال بالدرايف.",
};

export default function CompetencyBoard({ locale, assessments, supervisors, driveUrl, drive, today, initialId }: { initialId?: string; locale: string; assessments: Assessment[]; supervisors: BoardEvaluator[]; driveUrl: string; drive?: DriveState; today: string }) {
  const router = useRouter();
  const [filter, setFilter] = useState<Alert | null>(null);
  const [evaluator, setEvaluator] = useState("all");
  const [track, setTrack] = useState("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Assessment | null>(() => assessments.find((a) => a.id === initialId) || null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string; link?: string } | null>(null);

  const names = useMemo(() => new Map(supervisors.map((s) => [s.id, s.name])), [supervisors]);
  const evaluators = supervisors.filter((s) => s.evaluator && s.active);
  const clinical = supervisors.find((s) => s.clinical);

  const rows = assessments.map((a) => ({ a, column: boardStage(a, today), alerts: alertsOf(a, today) }));
  const visible = rows.filter(({ a, alerts }) =>
    (!filter || alerts.includes(filter)) && (evaluator === "all" || a.evaluatorId === evaluator) && (track === "all" || a.track === track)
    && (!q.trim() || `${a.name} ${a.email}`.toLowerCase().includes(q.trim().toLowerCase())));
  const count = (k: Alert) => rows.filter((r) => r.alerts.includes(k)).length;
  const closed = visible.filter((r) => r.column === "closed");

  // Credits: stored ones, plus a period that ran out after the interview and was not renewed yet.
  const month = today.slice(0, 7);
  const credits = rows.flatMap(({ a }) => a.credited ? [{ evaluatorId: a.credited.evaluatorId, month: a.credited.month }]
    : isExpired(a, today) && reachedInterview(a) && a.evaluatorId ? [{ evaluatorId: a.evaluatorId, month: monthOf(deadlineOf(a)) }] : []);

  const tiles: [Alert, string, boolean][] = [
    ["link", "دفعوا ولم يُربطوا بعد", false],
    ["late_review", "أكثر من 5 أيام عمل", true],
    ["deadline_soon", "أقل من 3 أسابيع متبقية", true],
    ["awaiting_evaluator_sign", "اجتازوا المقابلة", false],
    ["ready_to_send", "راجعي الحالة ثم أرسلي النموذج", true],
    ["awaiting_clinical", clinical ? `يُضاف توقيع ${clinical.name.trim()} في اليوم التالي` : "لم يُحدد المشرف الإكلينيكي", !clinical],
  ];

  const done = (text: string, link?: string) => { setNotice({ ok: true, text, link }); setOpen(null); setAdding(false); router.refresh(); };

  return (
    <div className="ca" dir="rtl">
      <header className="ca-head">
        <div>
          <h2>تقييم الكفاءة ABAT</h2>
          <p>كل متدرب في مرحلته ومن ينتظر من. المهلة 3 أشهر من تاريخ الدفع، والمقابلات {MAX_INTERVIEWS}.</p>
        </div>
        <div className="ca-head-actions">
          <a className="ca-btn" href={driveUrl} target="_blank" rel="noreferrer"><UiIcon name="folder" size={16} /> مجلد الدرايف</a>
          <button type="button" className="ca-btn is-primary" onClick={() => setAdding(true)}><UiIcon name="plus" size={16} /> إضافة متدرب للتقييم</button>
        </div>
      </header>

      {drive && (drive.ok
        ? <p className="ca-drive is-ok" role="status">الدرايف متصل: المنصة ترفع إلى «{drive.name}» وتشارك المجلدات وتحذف الفيديوهات القديمة.</p>
        : (
          <div className="ca-drive is-bad" role="alert">
            <b>الرفع لن يعمل حتى يُصلح الاتصال بالدرايف.</b>
            <span>{DRIVE_PROBLEM[drive.problem] || DRIVE_PROBLEM.ERROR}</span>
            {["NOT_MEMBER", "ROLE"].includes(drive.problem) && drive.account && (
              <span>الحل: افتحي المساحة المشتركة ← إدارة الأعضاء ← أضيفي هذا البريد بصلاحية «مدير المحتوى»: <code dir="ltr">{drive.account}</code> <button type="button" className="ca-linkbtn" onClick={() => navigator.clipboard?.writeText(drive.account)}>نسخ</button></span>
            )}
          </div>
        ))}

      {notice && (
        <p className={`ca-notice ${notice.ok ? "is-ok" : "is-bad"}`} role="status">
          {notice.text}
          {notice.link && <> <button type="button" className="ca-linkbtn" onClick={() => navigator.clipboard?.writeText(notice.link!)}>نسخ رابط الدخول</button></>}
        </p>
      )}

      <section className="ca-tiles" aria-label="ما يحتاج متابعتك">
        {tiles.map(([key, hint, alert]) => (
          <button key={key} type="button" aria-pressed={filter === key} className={alert && count(key) ? "is-alert" : ""} onClick={() => setFilter(filter === key ? null : key)}>
            <span>{ALERT_LABEL[key]}</span><b>{count(key)}</b><small>{hint}</small>
          </button>
        ))}
      </section>

      <div className="ca-filters">
        <label className="ca-search"><span className="ca-sr">بحث</span><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث بالاسم أو البريد" /></label>
        <label><span>المقيّم</span><select value={evaluator} onChange={(e) => setEvaluator(e.target.value)}><option value="all">كل المقيّمين</option>{supervisors.filter((s) => s.evaluator).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label><span>المسار</span><select value={track} onChange={(e) => setTrack(e.target.value)}><option value="all">الكل</option><option value="new">{TRACK_LABEL.new}</option><option value="renewal">{TRACK_LABEL.renewal}</option></select></label>
        {filter && <button type="button" className="ca-chip" onClick={() => setFilter(null)}>{ALERT_LABEL[filter]} ×</button>}
      </div>

      {assessments.length === 0 ? (
        <div className="ca-empty"><h3>لا يوجد متدربون في تقييم الكفاءة بعد</h3><p>ابدئي بتحديد المقيّمين من «المقيّمون والصلاحيات» أسفل الصفحة، ثم أضيفي أول متدرب.</p></div>
      ) : (
        <section className="ca-board-wrap" aria-label="مراحل التقييم">
          <div className="ca-board">
            {STAGES.map((s) => {
              const cards = visible.filter((r) => r.column === s.key);
              return (
                <div key={s.key} className="ca-col" style={{ background: s.tint }}>
                  <div className="ca-col-head"><h3>{s.label}</h3><em>{rows.filter((r) => r.column === s.key).length}</em></div>
                  <small>{s.who}</small>
                  {cards.map(({ a, alerts }) => <Card key={a.id} a={a} alerts={alerts} evaluatorName={a.evaluatorId ? names.get(a.evaluatorId) : undefined} today={today} onOpen={() => setOpen(a)} />)}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <div className="ca-split">
        <section className="ca-panel" aria-label="مغلقة">
          <h3>انتهت المهلة أو المحاولات أو انسحب <em className="is-bad">{rows.filter((r) => r.column === "closed").length}</em></h3>
          <p>يعود المتدرب منها بتجديد الاشتراك: مهلة 3 أشهر جديدة و{attemptsLabel(MAX_INTERVIEWS)}. المهارات المقبولة تبقى مقبولة.</p>
          {closed.length === 0 ? <p className="ca-dim">لا أحد هنا.</p> : closed.map(({ a }) => (
            <div key={a.id} className="ca-row">
              <span><b>{a.name}</b><small>{a.stage === "failed" ? `لم يجتز ${MAX_INTERVIEWS} مقابلات` : a.stage === "withdrawn" ? "انسحب" : `انتهت المهلة في ${deadlineOf(a)}`} · {a.evaluatorId ? names.get(a.evaluatorId) : "بلا مقيّم"}</small></span>
              <button type="button" className="ca-btn-sm" onClick={() => setOpen(a)}>فتح</button>
            </div>
          ))}
        </section>

        <section className="ca-panel" aria-label="عدّاد المقيّمين">
          <h3>عدّاد المقيّمين</h3>
          <p>يُحسب التقييم عند الاجتياز، أو إذا توقف المتدرب بعد ما وصل للمقابلة (انتهت المحاولات أو المهلة أو انسحب).</p>
          <div className="ca-table-wrap">
            <table className="ca-table">
              <thead><tr><th scope="col">المقيّم</th><th scope="col">حاليًا</th><th scope="col">هذا الشهر</th><th scope="col">الشهر الماضي</th><th scope="col">الرخصة</th></tr></thead>
              <tbody>
                {supervisors.filter((s) => s.evaluator || credits.some((c) => c.evaluatorId === s.id)).map((s) => (
                  <tr key={s.id}>
                    <th scope="row">{s.name}</th>
                    <td>{rows.filter((r) => r.a.evaluatorId === s.id && r.column !== "closed" && r.column !== "done").length}</td>
                    <td><b>{credits.filter((c) => c.evaluatorId === s.id && c.month === month).length}</b></td>
                    <td>{credits.filter((c) => c.evaluatorId === s.id && c.month === prevMonth(month)).length}</td>
                    <td>{!s.expiresAt ? <span className="ca-tag is-warn">غير مسجلة</span> : credentialValid(s.expiresAt, today) ? <span className="ca-tag is-ok">{s.credential} · حتى {s.expiresAt}</span> : <span className="ca-tag is-bad">منتهية {s.expiresAt}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <Permissions supervisors={supervisors} onSaved={(t) => { setNotice({ ok: true, text: t }); router.refresh(); }} onError={(t) => setNotice({ ok: false, text: t })} />

      {adding && <AddDialog evaluators={evaluators} today={today} onClose={() => setAdding(false)} onDone={done} />}
      {open && <Detail a={open} locale={locale} evaluators={evaluators} names={names} today={today} onClose={() => setOpen(null)} onDone={done} />}
    </div>
  );
}

function Card({ a, alerts, evaluatorName, today, onOpen }: { a: Assessment; alerts: Alert[]; evaluatorName?: string; today: string; onOpen: () => void }) {
  const ready = readiness(a);
  const left = daysLeft(a, today);
  const progress = a.stage === "upload" || a.stage === "fix" || a.stage === "review";
  const label = a.stage === "upload" ? `${skillList(a).filter((d) => a.skills?.[d.key]?.fileId).length} من ${ready.total} مهارة مرفوعة`
    : a.stage === "fix" ? `جولة ${a.round || 1} · ${ready.pending.length} للتعديل` : a.stage === "review" ? `جولة ${a.round || 1} · ${ready.accepted} مقبولة` : "";
  const sub = a.stage === "interview" ? (a.nextInterview ? `موعد ${a.nextInterview.at.replace("T", " ")}` : "لم يُحدد موعد") + ` · مقابلة ${interviewsUsed(a) + 1} من ${MAX_INTERVIEWS}`
    : a.stage === "done" ? `اكتمل ${String(a.completedAt || "").slice(0, 10)}` : a.stage === "clinical" ? `التوقيع بتاريخ ${secondSignDay(a.verification?.evaluator?.signedAt)}` : a.stage === "send" ? "اكتمل التوقيعان" : a.stage === "sign" ? "اجتاز المقابلة" : dayLabel(left);
  const flag = alerts.find((x) => x === "late_review" || x === "deadline_soon" || x === "link");
  return (
    <button type="button" className="ca-card" onClick={onOpen}>
      <span className="ca-card-top"><b>{a.name}</b><em className={a.track === "renewal" ? "is-renew" : ""}>{a.track === "renewal" ? "تجديد" : "جديد"}</em></span>
      <span className="ca-card-ev">{evaluatorName || "لم يُربط بعد"}</span>
      {progress && <span className="ca-card-prog"><small>{label}</small><i><i style={{ width: `${Math.round((a.stage === "upload" ? skillList(a).filter((d) => a.skills?.[d.key]?.fileId).length : ready.accepted) / ready.total * 100)}%` }} /></i></span>}
      <span className="ca-card-tags"><span className={left <= 21 && progress ? "is-warn" : ""}>{sub}</span>{flag && <span className="is-bad">{ALERT_LABEL[flag]}</span>}</span>
    </button>
  );
}

/** Opens the dialog as modal on mount. */
function useModal() {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const el = ref.current; if (el && !el.open) el.showModal(); }, []);
  return ref;
}
const cancelWith = (onClose: () => void) => (e: React.SyntheticEvent) => { e.preventDefault(); onClose(); };

function AddDialog({ evaluators, today, onClose, onDone }: { evaluators: BoardEvaluator[]; today: string; onClose: () => void; onDone: (t: string, link?: string) => void }) {
  const dialogRef = useModal();
  const [form, setForm] = useState({ name: "", email: "", phone: "", track: "new", paidAt: today, evaluatorId: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    const { ok, data } = await call("POST", form);
    setBusy(false);
    if (!ok) return setError(err(data.error));
    onDone(data.warning ? `أُضيف ${form.name}، لكن تعذّر ربطه بالمقيّم: ${err(data.warning)}` : form.evaluatorId ? `أُضيف ${form.name} ورُبط بالمقيّم، ووصلته رسالة الدخول.` : `أُضيف ${form.name}. اربطيه بمقيّم ليبدأ.`, data.inviteLink);
  }
  return (
    <dialog ref={dialogRef} className="ca-dialog" onCancel={cancelWith(onClose)} aria-labelledby="ca-add-title">
      <form onSubmit={submit}>
        <header><h3 id="ca-add-title">إضافة متدرب لتقييم الكفاءة</h3><button type="button" onClick={onClose} aria-label="إغلاق">×</button></header>
        <div className="ca-form">
          <label>الاسم الكامل<input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label>البريد الإلكتروني<input required type="email" dir="ltr" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
          <label>الجوال<input dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
          <label>المسار<select value={form.track} onChange={(e) => setForm({ ...form, track: e.target.value })}><option value="new">{TRACK_LABEL.new}</option><option value="renewal">{TRACK_LABEL.renewal}</option></select></label>
          <label>تاريخ الدفع<input required type="date" max={today} value={form.paidAt} onChange={(e) => setForm({ ...form, paidAt: e.target.value })} /><small>تبدأ منه مهلة الثلاثة أشهر.</small></label>
          <label>المقيّم<select value={form.evaluatorId} onChange={(e) => setForm({ ...form, evaluatorId: e.target.value })}><option value="">لاحقًا</option>{evaluators.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>{evaluators.length === 0 && <small>لا يوجد مقيّمون بعد: حدديهم من «المقيّمون والصلاحيات».</small>}</label>
        </div>
        {error && <p className="ca-error" role="alert">{error}</p>}
        <footer><button type="button" className="ca-btn-sm" onClick={onClose}>إلغاء</button><button className="ca-btn-sm is-primary" disabled={busy}>{busy ? "جارٍ الإضافة…" : "إضافة"}</button></footer>
      </form>
    </dialog>
  );
}

function Detail({ a, locale, evaluators, names, today, onClose, onDone }: { a: Assessment; locale: string; evaluators: BoardEvaluator[]; names: Map<string, string>; today: string; onClose: () => void; onDone: (t: string, link?: string) => void }) {
  const dialogRef = useModal();
  const [evaluatorId, setEvaluatorId] = useState(a.evaluatorId || "");
  const [paidAt, setPaidAt] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ready = readiness(a);
  const expired = isExpired(a, today);
  const closed = ["failed", "withdrawn"].includes(a.stage) || expired;
  async function act(body: Record<string, unknown>, text: string, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true); setError("");
    const { ok, data } = await call("PATCH", { id: a.id, ...body });
    setBusy(false);
    if (!ok) return setError(err(data.error));
    onDone(text, data.inviteLink);
  }
  const stageLabel = (s: Stage) => STAGES.find((x) => x.key === s)?.label || (s === "failed" ? "انتهت المحاولات" : s === "withdrawn" ? "منسحب" : s);
  return (
    <dialog ref={dialogRef} className="ca-dialog is-wide" onCancel={cancelWith(onClose)} aria-labelledby="ca-detail-title">
      <header><h3 id="ca-detail-title">{a.name}</h3><button type="button" onClick={onClose} aria-label="إغلاق">×</button></header>
      <div className="ca-detail">
        {["sign", "clinical", "send"].includes(a.stage) && <Completion a={a} busy={busy} act={act} />}
        <dl className="ca-facts">
          <div><dt>المرحلة</dt><dd>{expired ? "انتهت المهلة" : stageLabel(a.stage)}</dd></div>
          <div><dt>المسار</dt><dd>{TRACK_LABEL[a.track]}</dd></div>
          <div><dt>البريد</dt><dd dir="ltr">{a.email}</dd></div>
          <div><dt>الدفع والمهلة</dt><dd>{a.paidAt} ← {deadlineOf(a)} ({dayLabel(daysLeft(a, today))})</dd></div>
          <div><dt>المقيّم</dt><dd>{a.evaluatorId ? names.get(a.evaluatorId) : "لم يُربط"}</dd></div>
          <div><dt>المقابلات</dt><dd>{interviewsUsed(a)} من {MAX_INTERVIEWS}{a.nextInterview ? ` · القادمة ${a.nextInterview.at.replace("T", " ")}` : ""}</dd></div>
          <div><dt>المهارات</dt><dd>{ready.accepted} مقبولة من {ready.total}{a.round ? ` · جولة ${a.round}` : ""}</dd></div>
          {a.credited && <div><dt>عدّاد المقيّم</dt><dd>محسوب في {a.credited.month}</dd></div>}
        </dl>

        {(a.interviews || []).length > 0 && (
          <div className="ca-history"><h4>المقابلات</h4>{(a.interviews || []).map((i, n) => <p key={n}>{n + 1}. {String(i.at || "").replace("T", " ")} · {i.result === "pass" ? "اجتياز" : i.result === "fail" ? "عدم اجتياز" : "لم يحضر"}{i.comments ? ` · ${i.comments}` : ""}</p>)}</div>
        )}

        {!["done", "sign", "clinical", "send"].includes(a.stage) && !closed && (
          <div className="ca-action">
            <label>{a.evaluatorId ? "نقل إلى مقيّم آخر" : "ربط بمقيّم"}<select value={evaluatorId} onChange={(e) => setEvaluatorId(e.target.value)}><option value="">اختاري المقيّم</option>{evaluators.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            <button type="button" className="ca-btn-sm is-primary" disabled={busy || !evaluatorId || evaluatorId === a.evaluatorId} onClick={() => act({ action: "link", evaluatorId }, a.evaluatorId ? "نُقل المتدرب للمقيّم الجديد، ووصلته صلاحية المجلد." : "رُبط المتدرب، ووصلته رسالة الدخول.")}>{a.evaluatorId ? "نقل" : "ربط وإرسال الدعوة"}</button>
          </div>
        )}
        {closed && a.stage !== "done" && (
          <div className="ca-action">
            <label>تاريخ دفع التجديد<input type="date" max={today} value={paidAt} onChange={(e) => setPaidAt(e.target.value)} /></label>
            <button type="button" className="ca-btn-sm is-primary" disabled={busy} onClick={() => act({ action: "renew", paidAt }, "جُدّدت الخدمة 3 أشهر، ووصل المتدرب إشعار.")}>تجديد الاشتراك</button>
          </div>
        )}
      </div>
      <footer>
        {error && <p className="ca-error" role="alert" style={{ flexBasis: "100%" }}>{error}</p>}
        {["clinical", "send", "done"].includes(a.stage) && <a className="ca-btn-sm" href={`/api/competency/form?id=${a.id}`} target="_blank">فتح نموذج الـ 15 ساعة</a>}
        {a.evaluatorId && !["done", "withdrawn", "send"].includes(a.stage) && <button type="button" className="ca-btn-sm" disabled={busy} onClick={() => act({ action: "resendInvite" }, "أُرسل رابط دخول جديد للمتدرب.")}>إعادة إرسال رابط الدخول</button>}
        {!["done", "withdrawn"].includes(a.stage) && <button type="button" className="ca-btn-sm is-danger" disabled={busy} onClick={() => act({ action: "withdraw" }, "سُجّل انسحاب المتدرب.", `تسجيل انسحاب ${a.name}؟${reachedInterview(a) ? "\nوصل للمقابلة، فيُحسب تقييمًا للمقيّم." : ""}`)}>تسجيل انسحاب</button>}
      </footer>
    </dialog>
  );
}

/** The admin's last check before the candidate gets the form: what was signed, by whom and when, then the send. */
function Completion({ a, busy, act }: { a: Assessment; busy: boolean; act: (body: Record<string, unknown>, text: string, confirmText?: string) => void }) {
  const [nameEn, setNameEn] = useState(a.intake?.nameEn || "");
  const [note, setNote] = useState("");
  const [returning, setReturning] = useState(false);
  const v = a.verification || {}, ready = readiness(a), pass = (a.interviews || []).findLast((i) => i.result === "pass");
  const signed = (s?: { name: string; credential: string; signedAt: string; phone?: string }) => (s ? `${s.name}، ${s.credential}، بتاريخ ${signatureDay(s.signedAt)}${s.phone ? "" : "، ورقم الجوال ناقص"}` : "");
  const checks: [string, string, boolean][] = [
    ["المهارات", `${ready.accepted} مقبولة من ${ready.total}`, ready.accepted === ready.total],
    ["المقابلة", pass ? `اجتياز في ${String(pass.at || "").slice(0, 10)}` : "لا يوجد اجتياز مسجل", !!pass],
    ["فترة العمل الميداني", v.periodStart && v.periodEnd ? `${v.periodStart} إلى ${v.periodEnd}` : "غير محددة", !!(v.periodStart && v.periodEnd)],
    ["توقيع المقيّم", signed(v.evaluator) || "لم يوقّع بعد", !!v.evaluator?.phone],
    ["توقيع المشرف", signed(v.clinical) || (a.secondSignBlockedAt ? "متوقف: اعتماد المشرف منتهٍ، حدّثي تاريخه في ملفه" : v.evaluator ? `يُضاف بتاريخ ${secondSignDay(v.evaluator.signedAt)}` : "بعد توقيع المقيّم"), !!v.clinical],
  ];
  return (
    <section className="ca-complete" aria-label="مراجعة النموذج وإرساله">
      <h4>{a.stage === "send" ? "أنهى تقييم الكفاءة: راجعي ثم أرسلي" : "حالة النموذج"}</h4>
      <ul>{checks.map(([label, text, ok]) => <li key={label} className={ok ? "is-ok" : "is-wait"}><UiIcon name={ok ? "check" : "clock"} size={15} /><b>{label}</b><span>{text}</span></li>)}</ul>
      <div className="ca-action">
        <label>الاسم الإنجليزي في النموذج، كما في الجواز<input dir="ltr" value={nameEn} onChange={(e) => setNameEn(e.target.value)} /></label>
        <button type="button" className="ca-btn-sm" disabled={busy || !nameEn.trim() || nameEn.trim() === (a.intake?.nameEn || "")} onClick={() => act({ action: "nameEn", nameEn }, "حُفظ الاسم الإنجليزي في النموذج.")}>حفظ الاسم</button>
      </div>
      {a.stage === "send" && (
        <>
          <p>يصل إلى <b dir="ltr">{a.email}</b> بريد التهنئة وخطوات التقديم، ومعه نموذج الساعات الموقّع ونموذج الخلفية الجنائية ودليل التسجيل في QABA. نسخة منه للمشرف.</p>
          <div className="ca-send">
            <button type="button" className="ca-btn-sm is-primary" disabled={busy || checks.some(([, , ok]) => !ok)} onClick={() => act({ action: "send" }, `وصل ${a.name} بريد الاجتياز مع النموذج والمرفقات.`, `إرسال النموذج والمرفقات إلى ${a.name}؟`)}>{busy ? "جارٍ الإرسال…" : "إرسال للمتدرب"}</button>
            <button type="button" className="ca-btn-sm" disabled={busy} onClick={() => act({ action: "sendTrial" }, "وصلتك نسخة تجريبية على بريدك، ولم يصل المتدرب شيء.")}>نسخة تجريبية لي</button>
          </div>
        </>
      )}
      {a.stage !== "sign" && (returning ? (
        <div className="ca-action">
          <label>ما الذي يحتاج تصحيحًا؟<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <button type="button" className="ca-btn-sm is-danger" disabled={busy || !note.trim()} onClick={() => act({ action: "returnToEvaluator", note }, "عاد النموذج للمقيّم، ووصلته الملاحظة.")}>إعادة للمقيّم</button>
        </div>
      ) : <button type="button" className="ca-linkbtn" onClick={() => setReturning(true)}>في النموذج خطأ؟ أعيديه للمقيّم</button>)}
    </section>
  );
}

function Permissions({ supervisors, onSaved, onError }: { supervisors: BoardEvaluator[]; onSaved: (t: string) => void; onError: (t: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  const list = supervisors.filter((s) => s.active);
  async function set(s: BoardEvaluator, body: Record<string, boolean>, text: string) {
    setBusy(s.id);
    const { ok, data } = await call("PATCH", { action: "permissions", supervisorId: s.id, ...body });
    setBusy(null);
    if (!ok) onError(err(data.error));
    else onSaved(data.reshareFailed ? `${text} تعذّرت مشاركة ${data.reshareFailed} من المجلدات معه.` : data.reshared ? `${text} وفُتحت له مجلدات ${data.reshared} من المتدربين الحاليين.` : text);
  }
  return (
    <section className="ca-panel" aria-label="المقيّمون والصلاحيات">
      <div className="ca-panel-head">
        <div><h3>المقيّمون والصلاحيات</h3><p>تقييم الكفاءة صلاحية: لا يظهر القسم إلا لمن تحددينه هنا. المشرف الإكلينيكي توقيعه الثاني على كل النماذج.</p></div>
        <button type="button" className="ca-btn-sm" aria-expanded={show} onClick={() => setShow((v) => !v)}>{show ? "إخفاء" : `إدارة (${supervisors.filter((s) => s.evaluator).length} مقيّم)`}</button>
      </div>
      {show && (
        <div className="ca-table-wrap">
          <table className="ca-table">
            <thead><tr><th scope="col">المشرف</th><th scope="col">مقيّم كفاءة</th><th scope="col">المشرف الإكلينيكي</th><th scope="col">الاعتماد</th></tr></thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.id}>
                  <th scope="row">{s.name}<small dir="ltr">{s.email}</small></th>
                  <td><label className="ca-switch"><input type="checkbox" checked={s.evaluator} disabled={busy === s.id} onChange={(e) => set(s, { competencyEvaluator: e.target.checked }, e.target.checked ? `صار ${s.name} مقيّم كفاءة.` : `أُزيلت صلاحية التقييم عن ${s.name}.`)} /><span className="ca-sr">مقيّم كفاءة: {s.name}</span></label></td>
                  <td><label className="ca-switch"><input type="radio" name="clinical" checked={s.clinical} disabled={busy === s.id} onChange={() => set(s, { clinicalSigner: true }, `صار ${s.name} المشرف الإكلينيكي.`)} /><span className="ca-sr">المشرف الإكلينيكي: {s.name}</span></label></td>
                  <td>{s.credential ? `${s.credential} · ${s.number || "بلا رقم"} · ${s.expiresAt || "بلا تاريخ انتهاء"}` : <span className="ca-dim">غير مسجل — من الصفحة التعريفية للمشرف</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
