import Link from "next/link";
import { redirect } from "next/navigation";
import AdminPageLayout from "@/components/admin/layout/AdminPageLayout";
import { SupervisorFilter, TargetsForm } from "@/components/satisfaction/SatisfactionControls";
import TrendChart, { type TrendPoint } from "@/components/satisfaction/TrendChart";
import { requireAdmin } from "@/lib/auth/serverAuth";
import { indicators } from "@/lib/satisfaction/indicators";
import { averages, FIRST_MONTH, LOW_SCORE, monthLabel, monthsUpTo, needsFollowUp, previousMonth, QUESTIONS, satisfiedShare, type SurveyAnswer } from "@/lib/satisfaction/model";
import { indicatorData, readTargets, surveyReports } from "@/lib/satisfaction/server";
import { riyadhToday } from "@/lib/trainee/leave";
import "@/styles/satisfaction.css";

export const dynamic = "force-dynamic";

const TRAINEES = "#0d40fc", SUPERVISORS = "#eb6834", MONTHS_SHOWN = 6;
const Score = ({ value }: { value: number | undefined }) =>
  value === undefined ? <>—</> : <span className={value <= LOW_SCORE ? "satr-low" : ""}>{value.toFixed(1)}</span>;
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "ar");
const shortMonth = (month: string) => monthLabel(month).split(" ")[0];
const place = (score: number) => `${((score - 1) / 4) * 100}%`;
/** A round top for an axis that starts at zero. */
const axisTop = (value: number) => [1, 2, 4, 6, 8, 10, 20, 30, 40, 60, 80, 100, 200, 300, 500, 1000].find((n) => n >= value) || Math.ceil(value);

function Change({ now, before, month, unit = "" }: { now?: number | null; before?: number | null; month: string; unit?: string }) {
  if (now === undefined || now === null || before === undefined || before === null) return <small>لا توجد بيانات سابقة للمقارنة</small>;
  const change = Math.round((now - before) * 10) / 10;
  return <small>{change === 0 ? "مثل" : <><b>{change > 0 ? "↑" : "↓"} {Math.abs(change)}{unit}</b> عن</>} {shortMonth(month)}</small>;
}

/** «تقييم الرضا»: survey answers compared month by month, beside what the platform records itself. Administration only. */
export default async function Page({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ month?: string; supervisor?: string }> }) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  if (!(await requireAdmin())) redirect(`/${locale}/login?portal=admin`);
  const today = riyadhToday(), thisMonth = today.slice(0, 7);
  const months = monthsUpTo(thisMonth, 12, FIRST_MONTH).reverse();
  const month = months.includes(String(query.month)) ? String(query.month) : months[0];
  const before = previousMonth(month);
  const surveyMonths = monthsUpTo(month, MONTHS_SHOWN, FIRST_MONTH), shownMonths = monthsUpTo(month, MONTHS_SHOWN);

  const [{ reports, names, supervisors, demoIds }, targets] = await Promise.all([surveyReports(surveyMonths), readTargets()]);
  const observed = await indicatorData(shownMonths, demoIds);
  const options = [...supervisors].sort(byName);
  const chosen = options.some((s) => s.id === query.supervisor) ? String(query.supervisor) : "";
  const scoped = reports.map((r) => chosen ? {
    ...r,
    rows: r.rows.filter((a) => (a.role === "trainee" ? a.supervisorId : a.personId) === chosen),
    missingTrainees: r.missingTrainees.filter((t) => t.supervisorId === chosen),
    missingSupervisors: r.missingSupervisors.filter((s) => s.id === chosen),
  } : r).map((r) => {
    const trainee = r.rows.filter((a) => a.role === "trainee"), supervisor = r.rows.filter((a) => a.role === "supervisor");
    const asked = r.rows.length + r.missingTrainees.length + r.missingSupervisors.length;
    return {
      ...r, trainee, supervisor, traineeAverage: averages("trainee", trainee)?.all, supervisorAverage: averages("supervisor", supervisor)?.all,
      asked, rate: asked ? Math.round((r.rows.length / asked) * 100) : null, low: r.rows.filter(needsFollowUp).length,
    };
  });
  const now = scoped[scoped.length - 1], last = scoped.length > 1 ? scoped[scoped.length - 2] : undefined;

  const perSupervisor = [...new Set([...now.trainee.map((r) => r.supervisorId!), ...now.missingTrainees.map((t) => t.supervisorId)])].map((id) => {
    const own = now.trainee.filter((r) => r.supervisorId === id);
    return {
      id, name: names[id] || id, answers: own.length, total: own.length + now.missingTrainees.filter((t) => t.supervisorId === id).length,
      average: averages("trainee", own), before: averages("trainee", last?.trainee.filter((r) => r.supervisorId === id) || [])?.all,
    };
  }).sort(byName);
  const rated = perSupervisor.filter((s) => s.average);
  const observedNow = indicators(observed, shownMonths, chosen || undefined);
  const points = (key: "traineeAverage" | "supervisorAverage", list: "trainee" | "supervisor"): TrendPoint[] => scoped.map((r) =>
    ({ label: shortMonth(r.month), value: r[key] ?? null, text: r[key] === undefined ? "—" : `${r[key]!.toFixed(1)} من 5`, note: r[list].length ? `الردود ${r[list].length}` : "" }));

  const fromSupervisors = [...now.supervisor].sort((a, b) => a.personName.localeCompare(b.personName, "ar"));
  const who = (r: SurveyAnswer) => r.role === "trainee" ? `${r.personName}، عن ${names[r.supervisorId!] || "المشرف"}` : `${r.personName}، مشرف`;
  const notes = now.rows.filter((r) => r.comment || needsFollowUp(r)).sort((a, b) => a.scores.overall - b.scores.overall);
  const missing = (list: { id: string; name: string; onLeave: boolean; supervisorId?: string }[]) => list.length === 0
    ? <p className="satr-empty">الجميع أرسل تقييمه.</p>
    : <ul>{[...list].sort(byName).map((p) => <li key={p.id}>{p.name} <small>{[p.supervisorId ? names[p.supervisorId] : "", p.onLeave ? "في إجازة" : ""].filter(Boolean).join("، ")}</small></li>)}</ul>;
  const legend = <p className="satr-legend"><span><i style={{ background: TRAINEES }} />{shortMonth(month)}</span>{last && <span><i className="is-before" />{shortMonth(before)}</span>}</p>;
  const page = `/${locale}/admin/satisfaction`;

  return (
    <AdminPageLayout locale={locale} title="تقييم الرضا">
      <div className="satr">
        <div className="satr-bar">
          <nav className="satr-months" aria-label="الشهر">
            {months.map((m) => <Link key={m} href={`${page}?month=${m}${chosen ? `&supervisor=${encodeURIComponent(chosen)}` : ""}`} aria-current={m === month ? "page" : undefined}>{monthLabel(m)}</Link>)}
          </nav>
          <SupervisorFilter base={`${page}?month=${month}`} value={chosen} options={options} />
        </div>
        {month === thisMonth && <p className="satr-note">أرقام {shortMonth(month)} حتى اليوم، والشهر لم يكتمل.</p>}

        <div className="satr-stats">
          <div>رضا المتدربين<b><Score value={now.traineeAverage} /> من 5</b><span>الردود {now.trainee.length} من {now.trainee.length + now.missingTrainees.length}</span><Change now={now.traineeAverage} before={last?.traineeAverage} month={before} /></div>
          <div>رضا المشرفين<b><Score value={now.supervisorAverage} /> من 5</b><span>الردود {now.supervisor.length} من {now.supervisor.length + now.missingSupervisors.length}</span><Change now={now.supervisorAverage} before={last?.supervisorAverage} month={before} /></div>
          <div>نسبة من أرسل التقييم<b>{now.rate === null ? "—" : `${now.rate}%`}</b><span>{now.rows.length} من {now.asked}</span><Change now={now.rate} before={last?.rate} month={before} unit=" نقطة" /></div>
          <div>تقييمات تحتاج متابعة<b>{now.low}</b><span>الرضا العام 1 أو 2 من 5</span><Change now={now.low} before={last?.low} month={before} /></div>
        </div>

        <section>
          <h2>متوسط الرضا شهريًا</h2>
          {scoped.length < 2 ? <p className="satr-empty">بدأ التقييم في {monthLabel(FIRST_MONTH)}، ويظهر خط المقارنة مع تقييمات الشهر التالي.</p> : <>
            <p className="satr-legend"><span><i style={{ background: TRAINEES }} />المتدربون</span><span><i style={{ background: SUPERVISORS }} />المشرفون</span>{targets.satisfaction !== undefined && <span><i className="is-target" />هدف رضا المتدربين {targets.satisfaction}</span>}</p>
            <TrendChart title="متوسط الرضا شهريًا من 5" min={1} max={5} ticks={[1, 2, 3, 4, 5]} height={230} target={targets.satisfaction}
              series={[{ name: "المتدربون", color: TRAINEES, points: points("traineeAverage", "trainee") }, { name: "المشرفون", color: SUPERVISORS, points: points("supervisorAverage", "supervisor") }]} />
          </>}
        </section>

        <div className="satr-two">
          <section>
            <h2>متوسط تقييم كل مشرف</h2>
            {rated.length === 0 ? <p className="satr-empty">لا توجد تقييمات لهذا الشهر.</p> : <>
              {legend}
              <ul className="satr-dots">
                {rated.map((s) => <li key={s.id}>
                  <span>{s.name}<small>الردود {s.answers} من {s.total}</small></span>
                  <div aria-hidden="true">
                    {s.before !== undefined && <><em style={{ right: place(Math.min(s.before, s.average!.all)), width: `${(Math.abs(s.average!.all - s.before) / 4) * 100}%` }} /><i className="is-before" style={{ right: place(s.before) }} /></>}
                    <i style={{ right: place(s.average!.all) }} />
                  </div>
                  <b><Score value={s.average!.all} />{s.before !== undefined && <small>كان {s.before.toFixed(1)}</small>}</b>
                </li>)}
                <li className="satr-scale" aria-hidden="true"><span /><div>{[1, 2, 3, 4, 5].map((n) => <small key={n} style={{ right: place(n) }}>{n}</small>)}</div><b /></li>
              </ul>
            </>}
          </section>
          <section>
            <h2>نسبة الراضين في كل بند</h2>
            {now.trainee.length === 0 ? <p className="satr-empty">لا توجد تقييمات لهذا الشهر.</p> : <>
              {legend}
              <ul className="satr-bars">
                {QUESTIONS.trainee.map((q) => {
                  const share = satisfiedShare(now.trainee, q.key)!, was = satisfiedShare(last?.trainee || [], q.key);
                  return <li key={q.key}><span>{q.text}</span><div aria-hidden="true"><i style={{ width: `${share}%` }} />{was !== null && <i className="is-before" style={{ width: `${was}%` }} />}</div><b>{share}%{was !== null && <small>كانت {was}%</small>}</b></li>;
                })}
              </ul>
              <p className="satr-note">من أعطى 4 أو 5. عدد الردود {now.trainee.length}.</p>
            </>}
          </section>
        </div>

        <section>
          <h2>ما يسجله النظام فعليًا</h2>
          <p className="satr-note">{chosen ? names[chosen] : "كل المشرفين"}، من سجلات الساعات والجلسات والرسائل خلال آخر {MONTHS_SHOWN} أشهر. تتحدث كل عشر دقائق.</p>
          <div className="satr-observed">
            {observedNow.map((item) => {
              const current = item.points[item.points.length - 1], target = targets[item.key];
              const values = item.points.flatMap((p) => (p.value === null ? [] : [p.value])), top = item.percent ? 100 : axisTop(Math.max(0, target || 0, ...values));
              return <article key={item.key}>
                <h3>{item.title}</h3>
                <b>{current.text}</b>
                <small>{current.note}{target !== undefined && ` · الهدف ${target}${item.percent ? "%" : ` ${item.axis}`}`}</small>
                {values.length === 0 ? <p className="satr-empty">يظهر الرسم عند توفر البيانات.</p>
                  : <TrendChart title={item.title} max={top} ticks={[0, top / 2, top]} target={target} series={[{ name: item.title, color: TRAINEES, points: item.points.map((p) => ({ ...p, label: shortMonth(p.month) })) }]} />}
                <small>{item.about}</small>
              </article>;
            })}
          </div>
          <details><summary>عرض الأرقام في جدول</summary>
            <div className="satr-table"><table>
              <thead><tr><th>المؤشر</th>{shownMonths.map((m) => <th key={m}>{shortMonth(m)}</th>)}</tr></thead>
              <tbody>{observedNow.map((item) => <tr key={item.key}><td><b>{item.title}</b></td>{item.points.map((p) => <td key={p.month}>{p.text}<br /><small>{p.note}</small></td>)}</tr>)}</tbody>
            </table></div>
          </details>
          <TargetsForm targets={targets} />
        </section>

        <section>
          <h2>الملاحظات والتقييمات المنخفضة</h2>
          {notes.length === 0 ? <p className="satr-empty">لا توجد ملاحظات.</p> : (
            <ul>{notes.map((r) => <li key={`${r.role}_${r.personId}`}><b>{who(r)}</b> <small>الرضا العام <Score value={r.scores.overall} /> من 5</small><br />{r.comment || "بدون ملاحظة مكتوبة"}</li>)}</ul>
          )}
        </section>
        <section>
          <details><summary>تفاصيل تقييم المتدربين لكل مشرف</summary>
            {perSupervisor.length === 0 ? <p className="satr-empty">لا توجد تقييمات لهذا الشهر.</p> : (
              <div className="satr-table"><table>
                <thead><tr><th>المشرف</th><th>أرسلوا</th><th>المتوسط</th>{QUESTIONS.trainee.map((q) => <th key={q.key}>{q.text}</th>)}</tr></thead>
                <tbody>{perSupervisor.map((s) => (
                  <tr key={s.id}><td><b>{s.name}</b></td><td>{s.answers} من {s.total}</td><td><Score value={s.average?.all} /></td>
                    {QUESTIONS.trainee.map((q) => <td key={q.key}><Score value={s.average?.by[q.key]} /></td>)}</tr>
                ))}</tbody>
              </table></div>
            )}
          </details>
          <details><summary>تفاصيل تجربة المشرفين</summary>
            {fromSupervisors.length === 0 ? <p className="satr-empty">لم يصل أي تقييم بعد.</p> : (
              <div className="satr-table"><table>
                <thead><tr><th>المشرف</th>{QUESTIONS.supervisor.map((q) => <th key={q.key}>{q.text}</th>)}</tr></thead>
                <tbody>{fromSupervisors.map((r) => <tr key={r.personId}><td><b>{r.personName}</b></td>{QUESTIONS.supervisor.map((q) => <td key={q.key}><Score value={r.scores[q.key]} /></td>)}</tr>)}</tbody>
              </table></div>
            )}
          </details>
          <details><summary>متدربون لم يرسلوا التقييم، {now.missingTrainees.length}</summary>{missing(now.missingTrainees)}</details>
          <details><summary>مشرفون لم يرسلوا التقييم، {now.missingSupervisors.length}</summary>{missing(now.missingSupervisors)}</details>
        </section>
      </div>
    </AdminPageLayout>
  );
}
