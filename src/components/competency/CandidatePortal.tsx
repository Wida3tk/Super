"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import LogoutButton from "@/components/LogoutButton";
import {
  EMPLOYMENT_LABEL, MAX_INTERVIEWS, MAX_VIDEO_MB, TRACK_LABEL, daysLeft, deadlineOf, interviewsUsed, isExpired, readiness,
  requiredDocuments, skillList, type Assessment, type Employment,
} from "@/lib/competency/model";
import { UPLOAD_ERRORS, uploadCompetencyFile } from "@/lib/competency/uploadClient";
import "@/styles/competency.css";

const STEPS = [
  { key: "upload", label: "المتطلبات", stages: ["upload", "fix"] },
  { key: "review", label: "المراجعة", stages: ["review"] },
  { key: "interview", label: "المقابلة", stages: ["interview", "failed"] },
  { key: "sign", label: "التوقيع", stages: ["sign", "clinical"] },
  { key: "done", label: "النموذج", stages: ["done"] },
];
const SUBMIT_ERRORS: Record<string, string> = { NOT_READY: "بقيت خانات لم تُرفع بعد.", LOCKED: "أُرسلت المتطلبات بالفعل.", INVALID_INPUT: "أكمل كل الحقول، والاسم الإنجليزي بحروف إنجليزية كما في الجواز.", EXPIRED: UPLOAD_ERRORS.EXPIRED };

export default function CandidatePortal({ locale, assessment: a, evaluatorName, today }: { locale: string; assessment: Assessment; evaluatorName: string; today: string }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Record<string, number>>({});
  const expired = isExpired(a, today);
  const editable = (a.stage === "upload" || a.stage === "fix") && !expired;
  const ready = readiness(a);
  const stepIndex = STEPS.findIndex((s) => s.stages.includes(a.stage));
  const left = daysLeft(a, today);
  const lastInterview = (a.interviews || []).at(-1);

  async function post(body: Record<string, unknown>) {
    const res = await fetch("/api/competency", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, data };
  }

  async function upload(slot: string, file?: File | null) {
    if (!file) return;
    setMsg(null);
    setProgress((p) => ({ ...p, [slot]: 0 }));
    try {
      await uploadCompetencyFile(slot, file, (n) => setProgress((p) => ({ ...p, [slot]: n })));
      router.refresh();
    } catch (error) {
      setMsg({ ok: false, text: UPLOAD_ERRORS[(error as Error).message] || "تعذّر رفع الملف. أعد المحاولة." });
    } finally {
      setProgress((p) => { const n = { ...p }; delete n[slot]; return n; });
    }
  }

  async function submit() {
    setBusy(true); setMsg(null);
    const { ok, data } = await post({ action: "submit" });
    setBusy(false);
    if (!ok) return setMsg({ ok: false, text: SUBMIT_ERRORS[data.error] || "تعذّر الإرسال. أعد المحاولة." });
    setMsg({ ok: true, text: "أُرسلت المتطلبات للمراجعة. يراجعها المقيّم خلال 5 أيام عمل ويصلك بريد بالنتيجة." });
    router.refresh();
  }

  const uploading = Object.keys(progress).length > 0;

  return (
    <div className="cp" dir="rtl">
      <header className="cp-top">
        <div className="cp-top-in">
          <div className="cp-bar">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.svg" alt="سلوكيرا" />
            <LogoutButton locale={locale} />
          </div>
          <div>
            <h1>تقييم الكفاءة لفني تحليل السلوك</h1>
            <p>{TRACK_LABEL[a.track]}{evaluatorName ? ` · مقيّمك: ${evaluatorName}` : ""}</p>
          </div>
          <ol className="cp-steps" aria-label="مراحلك">
            {STEPS.map((s, i) => <li key={s.key} className={i < stepIndex ? "is-done" : i === stepIndex ? "is-now" : ""} aria-current={i === stepIndex ? "step" : undefined}><i />{s.label}</li>)}
          </ol>
        </div>
      </header>

      <main className="cp-main">
        <section className="cp-stats" aria-label="المهلة والمحاولات">
          {["sign", "clinical", "done"].includes(a.stage)
            ? <div><small>المهلة</small><b>{a.stage === "done" ? "اكتمل" : "اجتزت"}</b><small>{a.stage === "done" ? `في ${String(a.completedAt || "").slice(0, 10)}` : "لا تؤثر المهلة على التوقيع"}</small></div>
            : <div><small>متبقي من المهلة</small><b>{expired ? "انتهت" : `${Math.max(0, left)} يومًا`}</b><small>تنتهي {deadlineOf(a)}</small></div>}
          <div><small>المقابلات</small><b>{MAX_INTERVIEWS - interviewsUsed(a)} متاحة</b><small>من {MAX_INTERVIEWS} محاولات</small></div>
          <div><small>المهارات المقبولة</small><b>{ready.accepted} من {ready.total}</b><small>{a.round ? `جولة المراجعة ${a.round}` : "لم تُرسل بعد"}</small></div>
        </section>

        {msg && <p className={`cp-msg ${msg.ok ? "is-ok" : "is-bad"}`} role="status">{msg.text}</p>}

        {expired && <section className="cp-card is-warn"><h2>انتهت مهلة الخدمة</h2><p>مرت 3 أشهر من تاريخ التسجيل والدفع. للاستمرار تواصل مع الإدارة لتجديد الاشتراك، وتبقى المهارات المقبولة محفوظة.</p></section>}
        {a.stage === "withdrawn" && <section className="cp-card is-warn"><h2>الخدمة متوقفة</h2><p>تواصل مع الإدارة إن أردت العودة.</p></section>}
        {a.stage === "failed" && <section className="cp-card is-warn"><h2>انتهت محاولات المقابلة</h2><p>استخدمت المحاولات الثلاث. يمكنك تجديد الاشتراك للحصول على مهلة جديدة و3 محاولات، وتبقى المهارات المقبولة.</p></section>}

        {a.stage === "fix" && !expired && <section className="cp-card is-warn"><h2>لديك ملاحظات على {ready.pending.length} من المهارات</h2><p>أعد رفع هذه المهارات فقط ثم اضغط «إرسال للمراجعة». باقي المهارات مقبولة ولا تحتاج شيئًا.</p></section>}
        {a.stage === "review" && <section className="cp-card"><h2>متطلباتك عند المقيّم</h2><p>أُرسلت للمراجعة. المراجعة خلال 5 أيام عمل، ويصلك بريد بالنتيجة.</p></section>}
        {a.stage === "interview" && (
          <section className="cp-card">
            <h2>المقابلة المباشرة (30 دقيقة)</h2>
            {a.nextInterview
              ? <p>موعدك: <b>{a.nextInterview.at.replace("T", " الساعة ")}</b> (بتوقيت السعودية) · المحاولة {interviewsUsed(a) + 1} من {MAX_INTERVIEWS}.{a.nextInterview.link && <> <a href={a.nextInterview.link} target="_blank" rel="noreferrer">رابط الاجتماع</a></>}</p>
              : <p>اعتُمدت متطلباتك. سيحدد المقيّم الموعد ويصلك بالبريد. المقابلة أسئلة شفهية حول مهام فني تحليل السلوك.</p>}
            {lastInterview && lastInterview.result !== "pass" && <p className="cp-note">نتيجة المقابلة السابقة: {lastInterview.result === "absent" ? "لم تُعقد لعدم الحضور" : "لم تجتز"}{lastInterview.comments ? ` · ملاحظات المقيّم: ${lastInterview.comments}` : ""}</p>}
          </section>
        )}
        {["sign", "clinical"].includes(a.stage) && <section className="cp-card is-ok"><h2>مبروك، اجتزت المقابلة</h2><p>نموذج التحقق من العمل الميداني (15 ساعة) قيد التوقيع من المقيّم ثم المشرف الإكلينيكي. يصلك بريد عند اكتماله.</p></section>}
        {a.stage === "done" && (
          <section className="cp-card is-ok">
            <h2>اكتمل تقييم الكفاءة</h2>
            <p>نموذج الـ 15 ساعة موقّع من المقيّم والمشرف الإكلينيكي. أرفقه بطلبك في QABA واحتفظ بنسخة 7 سنوات.</p>
            <Link className="cp-btn" href={`/${locale}/competency/form/${a.id}`} target="_blank">فتح النموذج وطباعته</Link>
          </section>
        )}

        {a.stage === "upload" && !expired && <Intake a={a} onSaved={() => { setMsg({ ok: true, text: "حُفظت بياناتك." }); router.refresh(); }} onError={(t) => setMsg({ ok: false, text: t })} post={post} />}

        {(a.stage === "upload" || a.stage === "fix" || a.stage === "review") && (
          <>
            <section className="cp-card" aria-label="المرفقات">
              <h2>المرفقات</h2>
              <p>خطاب موافقة الأسرة مطلوب لجميع المتدربين، ويُضاف خطاب المركز إذا كنت موظفًا. اسم المشرف في خطاب المركز: أ. مصعب الزهراني (BCBA, LBA).</p>
              {requiredDocuments(a).map((d) => {
                const doc = a.documents?.[d.key];
                const slot = `doc:${d.key}`;
                return (
                  <div key={d.key} className="cp-item">
                    <div className="cp-item-top"><span><b>{d.title}</b>{d.hint && <small>{d.hint}</small>}</span><em className={`cp-chip ${doc ? "is-ok" : ""}`}>{doc ? "مرفوع ✓" : "مطلوب"}</em></div>
                    {progress[slot] !== undefined ? <Progress n={progress[slot]} /> : a.stage === "upload" && !expired && (
                      <label className={`cp-upload ${doc ? "is-done" : ""} ${uploading ? "is-disabled" : ""}`}>{doc ? `استبدال: ${doc.fileName}` : "اختيار الملف"}<input type="file" accept=".pdf,image/*,.docx,.xlsx" disabled={uploading} onChange={(e) => upload(slot, e.target.files?.[0])} /></label>
                    )}
                  </div>
                );
              })}
            </section>

            <section className="cp-card" aria-label="المهارات">
              <h2>المهارات · {ready.accepted} من {ready.total} مقبولة</h2>
              <p>لكل مهارة فيديو، وبعضها يحتاج ورقة بيانات. صوّر بجودة 720p، والحد {MAX_VIDEO_MB} ميجا للفيديو.</p>
              {skillList(a).map((d) => {
                const s = a.skills?.[d.key];
                const status = s?.status || "missing";
                const canEdit = editable && (a.stage === "upload" ? status !== "ok" : status === "fix" || status === "uploaded");
                const chip = status === "ok" ? ["is-ok", "مقبولة ✓"] : status === "fix" ? ["is-fix", "تحتاج تعديل"] : status === "submitted" ? ["", "عند المقيّم"] : status === "uploaded" ? ["is-ready", "جاهزة للإرسال"] : ["", s?.fileId || s?.sheetId ? "ناقصة" : "لم تُرفع"];
                return (
                  <article key={d.key} className={`cp-item ${status === "fix" ? "is-fix" : ""}`}>
                    <div className="cp-item-top"><span><small>مهارة {d.n}</small><b>{d.title}</b></span><em className={`cp-chip ${chip[0]}`}>{chip[1]}</em></div>
                    {status === "fix" && s?.note && <p className="cp-note">ملاحظة المقيّم: {s.note}</p>}
                    {canEdit && (
                      <div className="cp-files">
                        {progress[`video:${d.key}`] !== undefined ? <Progress n={progress[`video:${d.key}`]} /> : (
                          <label className={`cp-upload ${s?.fileId ? "is-done" : ""} ${uploading ? "is-disabled" : ""}`}>{s?.fileId ? "إعادة رفع الفيديو" : "رفع الفيديو"}<input type="file" accept="video/*" disabled={uploading} onChange={(e) => upload(`video:${d.key}`, e.target.files?.[0])} /></label>
                        )}
                        {d.sheet && (progress[`sheet:${d.key}`] !== undefined ? <Progress n={progress[`sheet:${d.key}`]} /> : (
                          <label className={`cp-upload ${s?.sheetId ? "is-done" : ""} ${uploading ? "is-disabled" : ""}`}>{s?.sheetId ? `إعادة رفع: ${d.sheet}` : d.sheet}<input type="file" accept=".pdf,image/*,.docx,.xlsx" disabled={uploading} onChange={(e) => upload(`sheet:${d.key}`, e.target.files?.[0])} /></label>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })}
            </section>

            {editable && (
              <>
                {!ready.canSubmit && <p className="cp-msg is-bad" style={{ background: "#fff4e0", color: "#713f12" }}>{!ready.intakeDone && a.stage === "upload" ? "أكمل الإقرار والبيانات أولًا. " : ""}{ready.docsMissing.length ? `بقي: ${ready.docsMissing.join("، ")}. ` : ""}{ready.pending.length ? `بقيت ${ready.pending.length} من المهارات.` : ""}</p>}
                <button type="button" className="cp-submit" disabled={!ready.canSubmit || busy || uploading} onClick={submit}>{busy ? "جارٍ الإرسال…" : "إرسال للمراجعة"}</button>
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function Progress({ n }: { n: number }) {
  return <span className="cp-progress" role="status">يُرفع إلى الدرايف… {n}٪<i><i style={{ width: `${n}%` }} /></i></span>;
}

function Intake({ a, post, onSaved, onError }: { a: Assessment; post: (b: Record<string, unknown>) => Promise<{ ok: boolean; data: any }>; onSaved: () => void; onError: (t: string) => void }) {
  const i = a.intake || {};
  const [form, setForm] = useState({ agreed: !!i.agreed, nameAr: i.nameAr || a.name || "", nameEn: i.nameEn || "", phone: i.phone || a.phone || "", employment: (i.employment || "") as Employment | "" });
  const [busy, setBusy] = useState(false);
  const done = !!(i.agreed && i.nameAr && i.nameEn && i.phone && i.employment);
  const [open, setOpen] = useState(!done);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { ok, data } = await post({ action: "intake", ...form });
    setBusy(false);
    if (!ok) return onError(SUBMIT_ERRORS[data.error] || "تعذّر الحفظ.");
    setOpen(false);
    onSaved();
  }
  if (!open) return (
    <section className="cp-card is-ok"><h2>الإقرار والبيانات ✓</h2><p>{i.nameAr} · {i.nameEn} · {i.employment ? EMPLOYMENT_LABEL[i.employment] : ""}</p><button type="button" className="cp-btn" style={{ background: "#fff", color: "#9d174d", border: "1px solid #f9a8d4" }} onClick={() => setOpen(true)}>تعديل</button></section>
  );
  return (
    <form className="cp-card" onSubmit={save} aria-label="الإقرار والبيانات">
      <h2>الإقرار والبيانات</h2>
      <ul className="cp-terms">
        <li>المعلومات المذكورة هنا هي المعتمدة للتواصل، والبريد المسجل هو وسيلة استلام التعديلات.</li>
        <li>المهلة لإنهاء المتطلبات 3 أشهر من تاريخ التسجيل والدفع، وبعدها يجب التسجيل من جديد.</li>
        <li>تُراجع المتطلبات ويُرد عليها خلال 5 أيام عمل، وترفع المهارات المطلوب تعديلها فقط.</li>
        <li>بعد اعتماد المتطلبات تُجدول مقابلة مباشرة، وعدد محاولات المقابلة 3 مرات فقط.</li>
        <li>جميع المعلومات سرية ويطلع عليها المشرف الإكلينيكي ومساعد المشرف فقط، وقد قرأت مدونة الأخلاقيات وألتزم بها.</li>
      </ul>
      <div className="cp-form">
        <label className="cp-check"><input type="checkbox" checked={form.agreed} onChange={(e) => setForm({ ...form, agreed: e.target.checked })} required />أوافق على بنود الإقرار</label>
        <label>الاسم الثلاثي بالعربية<input required value={form.nameAr} onChange={(e) => setForm({ ...form, nameAr: e.target.value })} /></label>
        <label>الاسم الثلاثي بالإنجليزية كما في الجواز<input required dir="ltr" value={form.nameEn} onChange={(e) => setForm({ ...form, nameEn: e.target.value })} /></label>
        <label>رقم الجوال<input required dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
        <label>الحالة الوظيفية<select required value={form.employment} onChange={(e) => setForm({ ...form, employment: e.target.value as Employment })}><option value="">اختر</option>{(Object.keys(EMPLOYMENT_LABEL) as Employment[]).map((k) => <option key={k} value={k}>{EMPLOYMENT_LABEL[k]}</option>)}</select></label>
      </div>
      <button className="cp-btn" disabled={busy}>{busy ? "جارٍ الحفظ…" : "حفظ"}</button>
    </form>
  );
}
