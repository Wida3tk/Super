"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ATTESTATIONS, attemptsLabel, INTERVIEW_CHECKS, INTERVIEW_DOMAINS, INTERVIEW_ITEM_COUNT, MAX_INTERVIEWS, REVIEW_WORKING_DAYS, SCORES, TRACK_LABEL,
  credentialValid, secondSignDay, daysLeft, interviewsUsed, isExpired, requiredDocuments, skillList, workingDaysSince, type Assessment,
} from "@/lib/competency/model";
import { ChatThread } from "@/components/messages/Chat";
import "@/styles/competency.css";

const ERRORS: Record<string, string> = {
  REVIEW_INCOMPLETE: "قرّر في كل المهارات المرسلة قبل الإرسال.",
  NOTE_REQUIRED: "اكتب ملاحظة لكل مهارة تحتاج تعديلًا.",
  INVALID_TIME: "اختر موعدًا صحيحًا من اليوم فصاعدًا.",
  INVALID_LINK: "رابط الاجتماع يبدأ بـ https://",
  SCORES_REQUIRED: `اختر الدرجة في البنود الـ ${INTERVIEW_ITEM_COUNT}.`,
  CHECKS_REQUIRED: "أكّد بنود ما قبل الجلسة وما بعدها في قائمة المهام.",
  ATTESTATIONS_REQUIRED: "أشّر على الإقرارات الستة.",
  INVALID_PERIOD: "تحقق من تاريخي بداية الفترة ونهايتها.",
  CREDENTIAL_MISSING: "بيانات اعتمادك ناقصة (النوع والرقم وتاريخ الانتهاء). اطلب من الإدارة تحديثها في صفحتك التعريفية.",
  CREDENTIAL_EXPIRED: "اعتمادك منتهٍ حسب صفحتك التعريفية. لا يمكن التوقيع حتى يُحدَّث تاريخ الانتهاء.",
  NO_CLINICAL_SIGNER: "لم تحدد الإدارة المشرف الإكلينيكي بعد.",
  WRONG_STAGE: "تغيّرت مرحلة المتدرب. حدّث الصفحة.",
  PHONE_REQUIRED: "اكتب رقم جوالك مع رمز الدولة، بأرقام إنجليزية.",
  NAME_EN_REQUIRED: "اكتب اسمك بالإنجليزية كما في اعتمادك.",
};
const err = (code?: string) => (code && ERRORS[code]) || "تعذّر الحفظ. حاول مجددًا.";
const preview = (id: string) => `https://drive.google.com/file/d/${encodeURIComponent(id)}/preview`;
const view = (id: string) => `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;

async function call(body: Record<string, unknown>) {
  const res = await fetch("/api/competency/evaluate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

export default function CompetencyWorkspace({ locale, supervisor, assessments, roles, evaluatorNames, slots = [], initialId }: {
  locale: string; supervisor: any; assessments: Assessment[]; roles: { evaluator: boolean; clinical: boolean; clinicalAuto?: boolean; phone?: string }; evaluatorNames: Record<string, string>;
  slots?: { id: string; at: string; bookedBy: string | null }[]; initialId?: string;
}) {
  const today = new Date().toISOString().slice(0, 10);
  const mine = assessments.filter((a) => roles.evaluator && a.evaluatorId === supervisor.id);
  const groups: { title: string; items: Assessment[]; hint: (a: Assessment) => string; late?: (a: Assessment) => boolean }[] = [
    ...(roles.clinical ? [{ title: roles.clinicalAuto ? "يُضاف توقيعك تلقائيًا" : "بانتظار توقيعك (المشرف الإكلينيكي)", items: assessments.filter((a) => a.stage === "clinical"), hint: (a: Assessment) => roles.clinicalAuto ? `بتاريخ ${secondSignDay(a.verification?.evaluator?.signedAt)}` : `وقّع ${evaluatorNames[a.evaluatorId || ""] || "المقيّم"}` }] : []),
    ...(roles.evaluator ? [
      { title: "تنتظر مراجعتك", items: mine.filter((a) => a.stage === "review"), hint: (a: Assessment) => { const n = workingDaysSince(a.reviewDueFrom || today, today); return `جولة ${a.round || 1} · ${n === 0 ? "أُرسلت اليوم" : `أُرسلت قبل ${n} من أيام العمل`}`; }, late: (a: Assessment) => workingDaysSince(a.reviewDueFrom || today, today) > REVIEW_WORKING_DAYS },
      { title: "المقابلات", items: mine.filter((a) => a.stage === "interview" && !isExpired(a, today)), hint: (a: Assessment) => (a.nextInterview ? a.nextInterview.at.replace("T", " ") : "حدّد الموعد") + ` · ${interviewsUsed(a) + 1} من ${MAX_INTERVIEWS}` },
      { title: "بانتظار توقيعك", items: mine.filter((a) => a.stage === "sign"), hint: () => "اجتاز · نموذج الـ 15 ساعة" },
      { title: "عند المتدرب", items: mine.filter((a) => ["new", "upload", "fix"].includes(a.stage) && !isExpired(a, today)), hint: (a: Assessment) => a.stage === "fix" ? "يعدّل الملاحظات" : `يرفع المتطلبات · متبقي ${Math.max(0, daysLeft(a, today))} يومًا` },
      { title: "مكتملة ومغلقة", items: mine.filter((a) => ["clinical", "send", "done", "failed", "withdrawn"].includes(a.stage) || isExpired(a, today)), hint: (a: Assessment) => a.stage === "done" ? "اكتمل" : a.stage === "clinical" ? "جاري التوقيع من المشرف" : a.stage === "send" ? "اكتمل التوقيع، عند الإدارة" : a.stage === "failed" ? "انتهت المحاولات" : a.stage === "withdrawn" ? "انسحب" : "انتهت المهلة" },
    ] : []),
    ...(roles.clinical ? [{ title: "وقّعتها", items: assessments.filter((a) => ["send", "done"].includes(a.stage) && a.verification?.clinical?.by === supervisor.id), hint: (a: Assessment) => a.stage === "send" ? "عند الإدارة للإرسال" : `اكتمل ${String(a.completedAt || "").slice(0, 10)}` }] : []),
  ];
  const all = groups.flatMap((g) => g.items);
  const first = all.find((a) => a.id === initialId) || groups.find((g) => g.items.length && !g.title.startsWith("عند") && !g.title.startsWith("مكتملة") && !g.title.startsWith("وقّعتها"))?.items[0] || all[0];
  const [selectedId, setSelectedId] = useState<string | undefined>(first?.id);
  const selected = all.find((a) => a.id === selectedId);

  return (
    <div className="cw" dir="rtl">
      <div className="sp-pagehead">
        <h1 style={{ margin: 0, fontSize: 22 }}>تقييمات الكفاءة</h1>
        <p style={{ margin: "4px 0 0", fontSize: 13.5, color: "#5b6880" }}>{roles.evaluator ? "المتدربون المرتبطون بك: راجع المتطلبات، وأجرِ المقابلة، ووقّع نموذج الـ 15 ساعة." : "النماذج التي وقّعها المقيّمون وتنتظر توقيعك الثاني."}</p>
      </div>
      {roles.evaluator && <Slots slots={slots} names={Object.fromEntries(assessments.map((a) => [a.id, a.name]))} meetLink={String(supervisor.competencyMeetLink || "")} />}
      {all.length === 0 ? <div className="cw-empty">لا يوجد متدربون في تقييم الكفاءة مرتبطون بك حاليًا.</div> : (
        <div className="cw-layout">
          <aside className="cw-side" aria-label="قائمة التقييمات">
            {groups.filter((g) => g.items.length).map((g) => (
              <div key={g.title} className="cw-group">
                <h3>{g.title}<em>{g.items.length}</em></h3>
                {g.items.map((a) => (
                  <button key={a.id} type="button" className={`cw-item ${g.late?.(a) ? "is-late" : ""}`} aria-current={a.id === selectedId} onClick={() => setSelectedId(a.id)}>
                    <b>{a.name}</b><small>{g.hint(a)}{g.late?.(a) ? " · متأخرة" : ""}</small>
                  </button>
                ))}
              </div>
            ))}
          </aside>
          <main className="cw-main">
            {selected ? <Detail key={selected.id} a={selected} locale={locale} supervisor={supervisor} roles={roles} today={today} /> : <div className="cw-empty">اختر متدربًا من القائمة.</div>}
          </main>
        </div>
      )}
    </div>
  );
}

function Detail({ a, locale, supervisor, roles, today }: { a: Assessment; locale: string; supervisor: any; roles: { evaluator: boolean; clinical: boolean; clinicalAuto?: boolean; phone?: string }; today: string }) {
  const isEvaluator = roles.evaluator && a.evaluatorId === supervisor.id;
  const expired = isExpired(a, today);
  return (
    <>
      <section className="cw-card">
        <div className="cw-top">
          <div><h2>{a.name}</h2><p>{TRACK_LABEL[a.track]}{a.intake?.employment ? ` · ${a.intake.employment === "seeking" ? "باحث عن عمل" : "موظف"}` : ""}{a.round ? ` · الجولة ${a.round}` : ""}</p></div>
          <div className="cw-tags">
            {!["sign", "clinical", "send", "done"].includes(a.stage) && <span className={`ca-tag ${daysLeft(a, today) <= 21 ? "is-warn" : "is-ok"}`}>{expired ? "انتهت المهلة" : `متبقي ${daysLeft(a, today)} يومًا`}</span>}
            <span className="ca-tag is-ok">المقابلات {interviewsUsed(a)} من {MAX_INTERVIEWS}</span>
          </div>
        </div>
        <div className="cw-docs">
          <b>المرفقات:</b>
          {requiredDocuments(a).map((d) => a.documents?.[d.key] ? <a key={d.key} href={view(a.documents[d.key].fileId)} target="_blank" rel="noreferrer">{d.title}</a> : <span key={d.key} style={{ color: "#5b6880" }}>{d.title}: لم يُرفع</span>)}
          {a.intake?.agreed && <span style={{ color: "#0b6b4a", fontWeight: 600 }}>الإقرار: موافق</span>}
        </div>
      </section>

      {isEvaluator && a.stage === "review" && !expired && <Review a={a} />}
      {isEvaluator && a.stage === "interview" && !expired && <InterviewPanel a={a} />}
      {isEvaluator && a.stage === "sign" && <SignPanel phone={roles.phone || ""} a={a} supervisor={supervisor} today={today} />}
      {roles.clinical && !roles.clinicalAuto && a.stage === "clinical" && <ClinicalPanel a={a} supervisor={supervisor} today={today} />}
      {["clinical", "send", "done"].includes(a.stage) && (isEvaluator || roles.clinical) && (
        <section className="cw-card">
          <h3>{a.stage === "clinical" ? "جاري التوقيع من المشرف" : a.stage === "send" ? "اكتمل التوقيع" : "اكتمل التقييم"}</h3>
          <p>{a.stage === "clinical" ? `تم توقيع المقيّم على نموذج الـ 15 ساعة. يُضاف توقيع المشرف بتاريخ ${secondSignDay(a.verification?.evaluator?.signedAt)}، ثم ينتقل للإدارة.` : a.stage === "send" ? "النموذج موقّع من المقيّم والمشرف، والإدارة تراجعه وترسله للمتدرب." : "النموذج موقّع من المقيّم والمشرف، ووصل المتدرب."}</p>
          <a className="ca-btn-sm" style={{ justifySelf: "start" }} href={`/api/competency/form?id=${a.id}`} target="_blank">فتح النموذج</a>
        </section>
      )}
      {isEvaluator && ["upload", "fix", "new"].includes(a.stage) && !expired && <section className="cw-card"><h3>عند المتدرب</h3><p>{a.stage === "fix" ? "أرسلت ملاحظاتك، والمتدرب يعدّل المهارات المطلوبة. يصلك بريد عندما يرسلها." : "المتدرب يعبّي البيانات ويرفع المتطلبات. يصلك بريد عندما يرسلها للمراجعة."}</p></section>}
      {(a.interviews || []).length > 0 && (
        <section className="cw-card"><h3>سجل المقابلات</h3>{(a.interviews || []).map((i, n) => <p key={n}>{n + 1}. {String(i.at || "").replace("T", " ")} · {i.result === "pass" ? "اجتياز" : i.result === "fail" ? "عدم اجتياز" : "لم يحضر"}{i.areas?.length ? ` · مجالات: ${i.areas.join("، ")}` : ""}{i.comments ? ` · ${i.comments}` : ""}</p>)}</section>
      )}
      {isEvaluator && !["withdrawn"].includes(a.stage) && <ChatCard a={a} />}
      {isEvaluator && <SkillList a={a} />}
    </>
  );
}

/** Read-only list of accepted skills once the review is done. */
function SkillList({ a }: { a: Assessment }) {
  if (a.stage === "review") return null;
  const items = skillList(a).filter((d) => a.skills?.[d.key]?.fileId || a.skills?.[d.key]?.sheetId);
  if (!items.length) return null;
  return (
    <section className="cw-card">
      <h3>المهارات</h3>
      {items.map((d) => {
        const s = a.skills![d.key];
        return <p key={d.key}>{d.n}. {d.title} · {s.status === "ok" ? "مقبولة" : s.status === "fix" ? "للتعديل" : "مرفوعة"}{s.fileId && <> · <a href={view(s.fileId)} target="_blank" rel="noreferrer">الفيديو</a></>}{s.sheetId && <> · <a href={view(s.sheetId)} target="_blank" rel="noreferrer">ورقة البيانات</a></>}</p>;
      })}
    </section>
  );
}

function Review({ a }: { a: Assessment }) {
  const router = useRouter();
  const waiting = skillList(a).filter((d) => a.skills?.[d.key]?.status === "submitted");
  const done = skillList(a).filter((d) => a.skills?.[d.key]?.status === "ok");
  const [dec, setDec] = useState<Record<string, { ok?: boolean; note: string }>>(() => Object.fromEntries(waiting.map((d) => [d.key, { note: "" }])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ok = waiting.filter((d) => dec[d.key]?.ok === true).length;
  const fix = waiting.filter((d) => dec[d.key]?.ok === false).length;
  const pending = waiting.length - ok - fix;
  async function send() {
    setBusy(true); setError("");
    const decisions = Object.fromEntries(waiting.map((d) => [d.key, { ok: dec[d.key].ok === true, note: dec[d.key].note }]));
    const { ok: success, data } = await call({ action: "review", id: a.id, decisions });
    setBusy(false);
    if (!success) return setError(err(data.error));
    router.refresh();
  }
  return (
    <>
      <p className="ca-dim" style={{ margin: 0 }}>الفيديوهات من درايف سلوكيرا، وتظهر لك عندما تكون مسجّلًا في المتصفح بحساب Google نفسه المسجل لدينا. إن لم يظهر الفيديو، افتحه من «فتح الفيديو في الدرايف».</p>
      {done.length > 0 && <section className="cw-card"><p>مقبولة من جولات سابقة ({done.length}): {done.map((d) => d.title).join("، ")}.</p></section>}
      {waiting.map((d) => {
        const s = a.skills![d.key];
        const choice = dec[d.key]?.ok;
        return (
          <article key={d.key} className={`cw-skill ${choice === true ? "is-ok" : choice === false ? "is-fix" : ""}`}>
            {s.fileId ? <iframe className="cw-video" src={preview(s.fileId)} title={`فيديو ${d.title}`} allow="autoplay; fullscreen" loading="lazy" /> : <div className="cw-novideo">لا يوجد فيديو</div>}
            <div className="cw-skill-body">
              <span>مهارة {d.n} من {skillList(a).length}</span>
              <h3>{d.title}</h3>
              <p style={{ fontSize: 12.5 }}>{s.fileId && <a href={view(s.fileId)} target="_blank" rel="noreferrer">فتح الفيديو في الدرايف</a>}{d.sheet && s.sheetId && <> · <a href={view(s.sheetId)} target="_blank" rel="noreferrer">{d.sheet}</a></>}</p>
              {s.note && <p className="cp-note" style={{ margin: 0, padding: "8px 10px", borderRadius: 10, background: "#fff4e0", color: "#713f12", fontSize: 12.5 }}>ملاحظتك السابقة: {s.note}</p>}
              <div className="cw-decide" role="group" aria-label={`قرارك في ${d.title}`}>
                <button type="button" className="is-ok" aria-pressed={choice === true} onClick={() => setDec({ ...dec, [d.key]: { ...dec[d.key], ok: true } })}>✓ مقبولة</button>
                <button type="button" className="is-fix" aria-pressed={choice === false} onClick={() => setDec({ ...dec, [d.key]: { ...dec[d.key], ok: false } })}>تحتاج تعديل</button>
              </div>
              {choice === false && <label style={{ display: "grid", gap: 4, fontSize: 12.5, fontWeight: 700, color: "#3c4a63" }}>ملاحظتك للمتدرب<textarea rows={2} value={dec[d.key].note} onChange={(e) => setDec({ ...dec, [d.key]: { ...dec[d.key], note: e.target.value } })} /></label>}
            </div>
          </article>
        );
      })}
      {error && <p className="ca-error" role="alert">{error}</p>}
      <div className="cw-bar">
        <span>مقبولة {ok} · للتعديل {fix} · لم تُراجع {pending}</span>
        <button type="button" disabled={busy || pending > 0 || waiting.some((d) => dec[d.key].ok === false && !dec[d.key].note.trim())} onClick={send}>
          {busy ? "جارٍ الإرسال…" : pending ? `أكمل مراجعة ${pending}` : fix ? `إرسال الملاحظات للمتدرب (${fix})` : "اعتماد المتطلبات والانتقال للمقابلة"}
        </button>
      </div>
    </>
  );
}

function InterviewPanel({ a }: { a: Assessment }) {
  const router = useRouter();
  const [at, setAt] = useState(a.nextInterview?.at || "");
  const [link, setLink] = useState(a.nextInterview?.link || "");
  const [scores, setScores] = useState<(number | "")[]>(() => Array(INTERVIEW_ITEM_COUNT).fill(""));
  const [comments, setComments] = useState("");
  const [areas, setAreas] = useState<string[]>(["", "", ""]);
  const [before, setBefore] = useState<boolean[]>(() => INTERVIEW_CHECKS.before.map(() => false));
  const [after, setAfter] = useState<boolean[]>(() => INTERVIEW_CHECKS.after.map(() => false));
  const [result, setResult] = useState<"pass" | "fail" | "absent" | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const offsets = useMemo(() => INTERVIEW_DOMAINS.reduce<number[]>((acc, d, i) => [...acc, i ? acc[i - 1] + INTERVIEW_DOMAINS[i - 1].items.length : 0], []), []);
  const attempt = interviewsUsed(a) + 1;
  // The form is kept in this browser while the interview runs, so a refresh or a dropped call loses nothing.
  const draftKey = `cw-interview-${a.id}-${attempt}`;
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    try {
      const d = JSON.parse(localStorage.getItem(draftKey) || "null");
      if (d && Array.isArray(d.scores) && d.scores.length === INTERVIEW_ITEM_COUNT) {
        setScores(d.scores); setComments(String(d.comments || "")); if (Array.isArray(d.areas)) setAreas(d.areas.map(String));
        if (Array.isArray(d.before)) setBefore(INTERVIEW_CHECKS.before.map((_, i) => d.before[i] === true));
        if (Array.isArray(d.after)) setAfter(INTERVIEW_CHECKS.after.map((_, i) => d.after[i] === true));
      }
    } catch { /* storage unavailable */ }
    setRestored(true);
  }, [draftKey]);
  useEffect(() => {
    if (!restored) return;
    try { localStorage.setItem(draftKey, JSON.stringify({ scores, comments, areas, before, after })); } catch { /* storage unavailable */ }
  }, [restored, draftKey, scores, comments, areas, before, after]);
  const checksDone = before.every(Boolean) && after.every(Boolean);
  async function schedule() {
    setBusy(true); setMsg(null);
    const { ok, data } = await call({ action: "schedule", id: a.id, at, link });
    setBusy(false);
    if (!ok) return setMsg({ ok: false, text: err(data.error) });
    setMsg({ ok: true, text: "حُفظ الموعد ووصل المتدرب بريد به." });
    router.refresh();
  }
  async function record() {
    if (!result) return;
    const text = result === "pass" ? "تسجيل اجتياز المتدرب؟" : result === "fail" ? `تسجيل عدم اجتياز؟ تُحتسب المحاولة ${attempt} من ${MAX_INTERVIEWS}.` : `تسجيل عدم حضور؟ تُحتسب المحاولة ${attempt} من ${MAX_INTERVIEWS}.`;
    if (!window.confirm(text)) return;
    setBusy(true); setMsg(null);
    const { ok, data } = await call({ action: "interview", id: a.id, result, scores: result === "absent" ? undefined : scores, comments, areas: areas.map((x) => x.trim()).filter(Boolean), checks: { before, after } });
    setBusy(false);
    if (!ok) return setMsg({ ok: false, text: err(data.error) });
    try { localStorage.removeItem(draftKey); } catch { /* storage unavailable */ }
    router.refresh();
  }
  const filled = scores.filter((s) => s !== "").length;
  return (
    <>
      <section className="cw-card">
        <h3>موعد المقابلة · المحاولة {attempt} من {MAX_INTERVIEWS}</h3>
        <p>اتفق مع المتدرب على الموعد (يمكنكما التنسيق من المحادثة أو البريد)، ثم سجّله هنا ليصله بالبريد.</p>
        <div className="cw-fields">
          <label>التاريخ والوقت (بتوقيت السعودية)<input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></label>
          <label>رابط الاجتماع (اختياري)<input dir="ltr" placeholder="https://" value={link} onChange={(e) => setLink(e.target.value)} /></label>
          <button type="button" className="ca-btn-sm is-primary" disabled={busy || !at} onClick={schedule}>{a.nextInterview ? "تحديث الموعد" : "حفظ الموعد"}</button>
        </div>
      </section>
      <section className="cw-card">
        <div className="cw-top"><h3>قائمة مهام تقييم الكفاءة</h3><button type="button" className="ca-btn-sm" onClick={() => setScores(Array(INTERVIEW_ITEM_COUNT).fill(1))}>تعيين الكل 1</button></div>
        <p>عبّئها أثناء المقابلة. تنحفظ تلقائيًا في هذا المتصفح حتى تحفظ النتيجة.</p>
        <div className="cw-domain">
          <h4>قبل جلسة التقييم</h4>
          {INTERVIEW_CHECKS.before.map((c, i) => (
            <label key={c} className="cw-check"><input type="checkbox" checked={before[i]} onChange={(e) => setBefore(before.map((v, k) => (k === i ? e.target.checked : v)))} /><span>{c}</span></label>
          ))}
        </div>
        <h4 className="cw-phase">أثناء جلسة التقييم · الدرجة 1 هي الأعلى ({filled} من {INTERVIEW_ITEM_COUNT})</h4>
        {INTERVIEW_DOMAINS.map((d, di) => (
          <div key={d.title} className="cw-domain">
            <h4>{d.title}</h4>
            {d.items.map((item, ii) => {
              const idx = offsets[di] + ii;
              return (
                <div key={item} className="cw-item-row">
                  <span>{item}</span>
                  <select aria-label={`الدرجة: ${item}`} value={scores[idx]} onChange={(e) => setScores(scores.map((s, k) => (k === idx ? (e.target.value ? Number(e.target.value) : "") : s)))}>
                    <option value="">—</option>{SCORES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
              );
            })}
          </div>
        ))}
        <div className="cw-domain">
          <h4>بعد جلسة التقييم</h4>
          {INTERVIEW_CHECKS.after.map((c, i) => (
            <label key={c} className="cw-check"><input type="checkbox" checked={after[i]} onChange={(e) => setAfter(after.map((v, k) => (k === i ? e.target.checked : v)))} /><span>{c}</span></label>
          ))}
        </div>
        <div className="cw-domain">
          <h4>مجالات للإنجاز، أو مواضيع ومهارات تحتاج مزيدًا من التدريب والإتقان (يراها المتدرب)</h4>
          {areas.map((v, i) => (
            <input key={i} className="cw-area" aria-label={`المجال ${i + 1}`} maxLength={300} value={v} onChange={(e) => setAreas(areas.map((x, k) => (k === i ? e.target.value : x)))} placeholder={`المجال ${i + 1}`} />
          ))}
          {areas.length < 8 && <button type="button" className="ca-btn-sm" style={{ justifySelf: "start" }} onClick={() => setAreas([...areas, ""])}>إضافة مجال</button>}
        </div>
        <label style={{ display: "grid", gap: 6, fontSize: 13.5, fontWeight: 700 }}>تعليقات عامة (اختياري، يراها المتدرب)<textarea rows={3} value={comments} onChange={(e) => setComments(e.target.value)} /></label>
        <div className="cw-results" role="group" aria-label="نتيجة المقابلة">
          <button type="button" className="is-pass" aria-pressed={result === "pass"} onClick={() => setResult("pass")}>اجتياز</button>
          <button type="button" className="is-fail" aria-pressed={result === "fail"} onClick={() => setResult("fail")}>عدم اجتياز</button>
          <button type="button" className="is-absent" aria-pressed={result === "absent"} onClick={() => setResult("absent")}>لم يحضر</button>
        </div>
        <p>{result === "pass" ? "ينتقل إلى توقيع نموذج الـ 15 ساعة، ويُحسب لك التقييم." : result === "fail" ? (attempt >= MAX_INTERVIEWS ? "هذه المحاولة الأخيرة: تُغلق الخدمة حتى يجدد، ويُحسب لك التقييم." : `تُحفظ الدرجات والتعليقات، ويبقى للمتدرب ${attemptsLabel(MAX_INTERVIEWS - attempt)}.`) : result === "absent" ? `تُحتسب محاولة (${attempt} من ${MAX_INTERVIEWS}).` : "اختر النتيجة بعد الجلسة."}</p>
        {msg && <p className={msg.ok ? "ca-notice is-ok" : "ca-error"} role="status">{msg.text}</p>}
        <button type="button" className="ca-btn-sm is-primary" disabled={busy || !result || (result !== "absent" && (filled < INTERVIEW_ITEM_COUNT || !checksDone))} onClick={record} style={{ justifySelf: "start" }}>{busy ? "جارٍ الحفظ…" : "حفظ النتيجة"}</button>
      </section>
    </>
  );
}

function Credential({ s, today, title }: { s: any; today: string; title: string }) {
  const valid = credentialValid(s.credentialExpiresAt, today);
  return (
    <div>
      <b>{title}</b>
      <span>{s.name} · {s.credentialType || "—"} · رقم {s.credentialNumber || "—"}</span>
      <span style={{ color: valid ? "#0b6b4a" : "#a61d1d", fontWeight: 700 }}>{!s.credentialExpiresAt ? "تاريخ انتهاء الاعتماد غير مسجل" : valid ? `ساري حتى ${s.credentialExpiresAt}` : `منتهٍ في ${s.credentialExpiresAt}: التوقيع متوقف`}</span>
    </div>
  );
}

function NameEn({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="cw-fields">
      <label>اسمك بالإنجليزية كما في اعتمادك (يظهر في نموذج QABA)<input dir="ltr" value={value} onChange={(e) => onChange(e.target.value)} placeholder="Full name" /></label>
    </div>
  );
}
const nameOk = (v: string) => /^[A-Za-z][A-Za-z .'-]{2,}$/.test(v.trim());

function SignPanel({ a, supervisor, today, phone: savedPhone }: { phone: string; a: Assessment; supervisor: any; today: string }) {
  const router = useRouter();
  const [phone, setPhone] = useState(savedPhone);
  const [period, setPeriod] = useState({ start: a.verification?.periodStart || "", end: a.verification?.periodEnd || today });
  const [checks, setChecks] = useState<boolean[]>(ATTESTATIONS.map(() => false));
  const [nameEn, setNameEn] = useState(String(supervisor.nameEn || ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const valid = credentialValid(supervisor.credentialExpiresAt, today) && !!supervisor.credentialNumber;
  async function sign() {
    if (!window.confirm("التوقيع الإلكتروني على نموذج التحقق من العمل الميداني باسمك وبيانات اعتمادك؟")) return;
    setBusy(true); setError("");
    const { ok, data } = await call({ action: "sign", id: a.id, periodStart: period.start, periodEnd: period.end, attestations: checks, nameEn, phone });
    setBusy(false);
    if (!ok) return setError(err(data.error));
    router.refresh();
  }
  return (
    <section className="cw-card">
      <h3>نموذج التحقق من العمل الميداني (15 ساعة)</h3>
      <p>اجتاز {a.name} المقابلة. راجع البيانات وأشّر على الإقرارات ثم وقّع، ويُضاف بعدها توقيع المشرف بتاريخ اليوم التالي.</p>
      {a.returnNote && <p className="ca-notice is-bad" role="status">أعادت الإدارة النموذج للتصحيح: {a.returnNote}</p>}
      <div className="cw-signers">
        <div><b>المتدرب (كما في الجواز)</b><span dir="ltr">{a.intake?.nameEn || a.name}</span><span>الساعات: 13.5 ممارسة + 1.5 إشراف = 15</span></div>
        <Credential s={supervisor} today={today} title="أنت: المشرف متوسط المستوى" />
      </div>
      <div className="cw-fields">
        <label>بداية فترة العمل الميداني<input type="date" max={today} value={period.start} onChange={(e) => setPeriod({ ...period, start: e.target.value })} /></label>
        <label>نهاية الفترة<input type="date" max={today} value={period.end} onChange={(e) => setPeriod({ ...period, end: e.target.value })} /></label>
      </div>
      <NameEn value={nameEn} onChange={setNameEn} />
      <div className="cw-fields"><label>رقم جوالك مع رمز الدولة، يظهر في نموذج QABA<input type="tel" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+9665XXXXXXXX" /></label></div>
      <fieldset className="cw-attest" dir="ltr">
        <legend>Supervisor attestations</legend>
        {ATTESTATIONS.map((t, i) => <label key={t}><input type="checkbox" checked={checks[i]} onChange={(e) => setChecks(checks.map((c, k) => (k === i ? e.target.checked : c)))} />{t}</label>)}
      </fieldset>
      {!valid && <p className="ca-error">{ERRORS[supervisor.credentialExpiresAt && supervisor.credentialNumber ? "CREDENTIAL_EXPIRED" : "CREDENTIAL_MISSING"]}</p>}
      {error && <p className="ca-error" role="alert">{error}</p>}
      <button type="button" className="ca-btn-sm is-primary" style={{ justifySelf: "start" }} disabled={busy || !valid || checks.some((c) => !c) || !period.start || !nameOk(nameEn) || phone.replace(/\D/g, "").length < 9} onClick={sign}>{busy ? "جارٍ التوقيع…" : "توقيع النموذج"}</button>
    </section>
  );
}

function ClinicalPanel({ a, supervisor, today }: { a: Assessment; supervisor: any; today: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ev = a.verification?.evaluator;
  const [nameEn, setNameEn] = useState(String(supervisor.nameEn || ""));
  const valid = credentialValid(supervisor.credentialExpiresAt, today) && !!supervisor.credentialNumber;
  async function sign() {
    if (!window.confirm("التوقيع الثاني بصفتك المشرف الإكلينيكي، وإرسال النموذج للإدارة؟")) return;
    setBusy(true); setError("");
    const { ok, data } = await call({ action: "clinicalSign", id: a.id, nameEn });
    setBusy(false);
    if (!ok) return setError(err(data.error));
    router.refresh();
  }
  return (
    <section className="cw-card">
      <h3>التوقيع الثاني: المشرف الإكلينيكي</h3>
      <p>اجتاز {a.name} المقابلة، ووقّع المقيّم على النموذج. بعد توقيعك ينتقل النموذج للإدارة لإرساله للمتدرب.</p>
      <div className="cw-signers">
        <div><b>المقيّم (وقّع)</b><span>{ev?.name} · {ev?.credential} · رقم {ev?.number}</span><span>{ev?.signedAt.slice(0, 10)} · الفترة {a.verification?.periodStart} ← {a.verification?.periodEnd}</span></div>
        <Credential s={supervisor} today={today} title="أنت: المشرف الماجستير" />
      </div>
      <NameEn value={nameEn} onChange={setNameEn} />
      {!valid && <p className="ca-error">{ERRORS[supervisor.credentialExpiresAt && supervisor.credentialNumber ? "CREDENTIAL_EXPIRED" : "CREDENTIAL_MISSING"]}</p>}
      {error && <p className="ca-error" role="alert">{error}</p>}
      <button type="button" className="ca-btn-sm is-primary" style={{ justifySelf: "start" }} disabled={busy || !valid || !nameOk(nameEn)} onClick={sign}>{busy ? "جارٍ التوقيع…" : "توقيع النموذج"}</button>
    </section>
  );
}

function ChatCard({ a }: { a: Assessment }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="cw-card">
      <div className="cw-top"><h3>المحادثة مع {a.name}</h3><button type="button" className="ca-btn-sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? "إخفاء" : "فتح المحادثة"}</button></div>
      {open && <div className="cw-chat"><ChatThread as="supervisor" id={`ce__${a.id}`} title={a.name} subtitle="تقييم الكفاءة" compact /></div>}
    </section>
  );
}

const SLOT_ERRORS: Record<string, string> = { INVALID_TIME: "اختر وقتًا قادمًا.", DUPLICATE: "هذا الموعد مضاف بالفعل.", TOO_MANY: "وصلت للحد: 60 موعدًا قادمًا.", BOOKED: "هذا الموعد محجوز ولا يُحذف. غيّر موعد المتدرب من ملفه.", INVALID_LINK: "الرابط يبدأ بـ https://" };

/** The evaluator's interview slots: candidates book them from their page. */
function Slots({ slots, names, meetLink }: { slots: { id: string; at: string; bookedBy: string | null }[]; names: Record<string, string>; meetLink: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState("");
  const [link, setLink] = useState(meetLink);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const free = slots.filter((s) => !s.bookedBy).length;
  async function post(body: Record<string, unknown>, ok: string) {
    setBusy(true); setMsg(null);
    const res = await fetch("/api/competency/slots", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: SLOT_ERRORS[data.error] || "تعذّر الحفظ." });
    setMsg({ ok: true, text: ok });
    if (body.action === "add") setAt("");
    router.refresh();
  }
  return (
    <section className="cw-card" aria-label="مواعيد المقابلات">
      <div className="cw-top">
        <div><h3>مواعيدي لمقابلات الكفاءة</h3><p>{free} موعد متاح · {slots.length - free} محجوز. يختار المتدرب منها بعد اعتماد متطلباته (بتوقيت السعودية).</p></div>
        <button type="button" className="ca-btn-sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? "إخفاء" : "إدارة المواعيد"}</button>
      </div>
      {open && (
        <>
          <div className="cw-fields">
            <label>موعد جديد (30 دقيقة)<input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></label>
            <button type="button" className="ca-btn-sm is-primary" disabled={busy || !at} onClick={() => post({ action: "add", at }, "أُضيف الموعد.")}>إضافة</button>
          </div>
          <div className="cw-fields">
            <label>رابط الاجتماع الثابت (يصل المتدرب مع الحجز)<input dir="ltr" placeholder="https://meet.google.com/…" value={link} onChange={(e) => setLink(e.target.value)} /></label>
            <button type="button" className="ca-btn-sm" disabled={busy || link === meetLink} onClick={() => post({ action: "link", link }, "حُفظ الرابط.")}>حفظ الرابط</button>
          </div>
          {msg && <p className={msg.ok ? "ca-notice is-ok" : "ca-error"} role="status">{msg.text}</p>}
          {slots.length === 0 ? <p>لا مواعيد بعد.</p> : (
            <div className="cw-slots">
              {slots.map((s) => (
                <span key={s.id} className={`cw-slot ${s.bookedBy ? "is-booked" : ""}`}>
                  {s.at.replace("T", " ")}{s.bookedBy ? ` · ${names[s.bookedBy] || "محجوز"}` : ""}
                  {!s.bookedBy && <button type="button" aria-label={`حذف موعد ${s.at.replace("T", " ")}`} disabled={busy} onClick={() => post({ action: "remove", slotId: s.id }, "حُذف الموعد.")}>×</button>}
                </span>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
