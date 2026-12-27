import Link from "next/link";
import { redirect } from "next/navigation";
import AdminPageLayout from "@/components/admin/layout/AdminPageLayout";
import { requireAdmin } from "@/lib/auth/serverAuth";
import { averages, FIRST_MONTH, LOW_SCORE, monthLabel, needsFollowUp, previousMonth, QUESTIONS, type SurveyAnswer } from "@/lib/satisfaction/model";
import { surveyReport } from "@/lib/satisfaction/server";
import { riyadhToday } from "@/lib/trainee/leave";
import "@/styles/satisfaction.css";

export const dynamic = "force-dynamic";

const Score = ({ value }: { value: number | undefined }) =>
  value === undefined ? <>—</> : <span className={value <= LOW_SCORE ? "satr-low" : ""}>{value.toFixed(1)}</span>;
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "ar");

/** «تقييم الرضا»: monthly answers from trainees and supervisors, for the administration only. */
export default async function Page({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ month?: string }> }) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  if (!(await requireAdmin())) redirect(`/${locale}/login?portal=admin`);
  const months: string[] = [];
  for (let m = riyadhToday().slice(0, 7); m >= FIRST_MONTH && months.length < 12; m = previousMonth(m)) months.push(m);
  const month = months.includes(String(query.month)) ? String(query.month) : months[0] || FIRST_MONTH;
  const { rows, missingTrainees, missingSupervisors, names } = await surveyReport(month);
  const fromTrainees = rows.filter((r) => r.role === "trainee");
  const fromSupervisors = rows.filter((r) => r.role === "supervisor").sort((a, b) => a.personName.localeCompare(b.personName, "ar"));
  const traineeAverage = averages("trainee", fromTrainees);
  const supervisorAverage = averages("supervisor", fromSupervisors);

  const perSupervisor = [...new Set([...fromTrainees.map((r) => r.supervisorId!), ...missingTrainees.map((t) => t.supervisorId)])].map((id) => {
    const own = fromTrainees.filter((r) => r.supervisorId === id);
    return { id, name: names[id] || id, answers: own.length, total: own.length + missingTrainees.filter((t) => t.supervisorId === id).length, average: averages("trainee", own) };
  }).sort(byName);
  const who = (r: SurveyAnswer) => r.role === "trainee" ? `${r.personName}، عن ${names[r.supervisorId!] || "المشرف"}` : `${r.personName}، مشرف`;
  const notes = rows.filter((r) => r.comment || needsFollowUp(r)).sort((a, b) => a.scores.overall - b.scores.overall);
  const missing = (list: { id: string; name: string; onLeave: boolean; supervisorId?: string }[]) => list.length === 0
    ? <p className="satr-empty">الجميع أرسل تقييمه.</p>
    : <ul>{[...list].sort(byName).map((p) => <li key={p.id}>{p.name} <small>{[p.supervisorId ? names[p.supervisorId] : "", p.onLeave ? "في إجازة" : ""].filter(Boolean).join("، ")}</small></li>)}</ul>;

  return (
    <AdminPageLayout locale={locale} title="تقييم الرضا">
      <div className="satr">
        <nav className="satr-months" aria-label="الشهر">
          {months.map((m) => <Link key={m} href={`/${locale}/admin/satisfaction?month=${m}`} aria-current={m === month ? "page" : undefined}>{monthLabel(m)}</Link>)}
        </nav>
        <div className="satr-stats">
          <div>تقييمات المتدربين<b>{fromTrainees.length} من {fromTrainees.length + missingTrainees.length}</b></div>
          <div>متوسط الرضا عن المشرفين<b><Score value={traineeAverage?.all} /></b>من 5</div>
          <div>تقييمات المشرفين<b>{fromSupervisors.length} من {fromSupervisors.length + missingSupervisors.length}</b></div>
          <div>متوسط رضا المشرفين<b><Score value={supervisorAverage?.all} /></b>من 5</div>
        </div>
        <section>
          <h2>تقييم المتدربين لكل مشرف</h2>
          {perSupervisor.length === 0 ? <p className="satr-empty">لا توجد تقييمات لهذا الشهر.</p> : (
            <div className="satr-table"><table>
              <thead><tr><th>المشرف</th><th>أرسلوا</th><th>المتوسط</th>{QUESTIONS.trainee.map((q) => <th key={q.key}>{q.text}</th>)}</tr></thead>
              <tbody>{perSupervisor.map((s) => (
                <tr key={s.id}><td><b>{s.name}</b></td><td>{s.answers} من {s.total}</td><td><Score value={s.average?.all} /></td>
                  {QUESTIONS.trainee.map((q) => <td key={q.key}><Score value={s.average?.by[q.key]} /></td>)}</tr>
              ))}</tbody>
            </table></div>
          )}
        </section>
        <section>
          <h2>تجربة المشرفين</h2>
          {fromSupervisors.length === 0 ? <p className="satr-empty">لم يصل أي تقييم بعد.</p> : (
            <div className="satr-table"><table>
              <thead><tr><th>المشرف</th>{QUESTIONS.supervisor.map((q) => <th key={q.key}>{q.text}</th>)}</tr></thead>
              <tbody>{fromSupervisors.map((r) => <tr key={r.personId}><td><b>{r.personName}</b></td>{QUESTIONS.supervisor.map((q) => <td key={q.key}><Score value={r.scores[q.key]} /></td>)}</tr>)}</tbody>
            </table></div>
          )}
        </section>
        <section>
          <h2>الملاحظات والتقييمات المنخفضة</h2>
          {notes.length === 0 ? <p className="satr-empty">لا توجد ملاحظات.</p> : (
            <ul>{notes.map((r) => <li key={`${r.role}_${r.personId}`}><b>{who(r)}</b> <small>الرضا العام <Score value={r.scores.overall} /> من 5</small><br />{r.comment || "بدون ملاحظة مكتوبة"}</li>)}</ul>
          )}
        </section>
        <section><h2>متدربون لم يرسلوا التقييم</h2>{missing(missingTrainees)}</section>
        <section><h2>مشرفون لم يرسلوا التقييم</h2>{missing(missingSupervisors)}</section>
      </div>
    </AdminPageLayout>
  );
}
