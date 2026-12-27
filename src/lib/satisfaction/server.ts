import "server-only";

import { adminDb } from "@/lib/firebase/admin";
import { offersSupervision } from "@/lib/admin/accountType";
import { leaveActive, riyadhToday } from "@/lib/trainee/leave";
import { answerId, openSurveys, startedInTime, supervisorForMonth, validateAnswer, type DueSurvey, type SurveyAnswer, type SurveyRole } from "./model";

const answers = () => adminDb.collection("satisfactionSurveys");
type Person = { id: string; accountType?: unknown; [key: string]: any };
export type Due = DueSurvey & { supervisorId: string | null; supervisorName: string };

const inService = (t: Person) => Boolean(t.currentSupervisorId) && !t.isDemo &&
  (t.lifecycleStage ? t.lifecycleStage === "active_service" : t.status === "active");
const startOf = (role: SurveyRole, p: Person) => (role === "trainee" ? p.lifecycleStageChangedAt : p.createdAt);

/** The survey this person should fill in now, or null. Nobody is asked while on leave. */
export async function dueSurvey(role: SurveyRole, person: Person, today = riyadhToday()): Promise<Due | null> {
  const open = openSurveys(today).filter((s) => startedInTime(startOf(role, person), s.month));
  if (!open.length || leaveActive(person.leave, today)) return null;
  if (role === "trainee" ? !inService(person) : !offersSupervision(person)) return null;
  const done = await Promise.all(open.map((s) => answers().doc(answerId(role, person.id, s.month)).get()));
  const due = open.find((_, i) => !done[i].exists);
  if (!due) return null;
  if (role === "supervisor") {
    const trainees = await adminDb.collection("trainees").where("currentSupervisorId", "==", person.id).get();
    return trainees.docs.some((d) => inService({ id: d.id, ...d.data() })) ? { ...due, supervisorId: null, supervisorName: "" } : null;
  }
  const assignments = await adminDb.collection("assignments").where("traineeId", "==", person.id).get();
  const supervisorId = supervisorForMonth(person.currentSupervisorId, assignments.docs.map((d) => d.data()), due.month);
  const supervisor = (await adminDb.collection("supervisors").doc(supervisorId).get()).data();
  // A supervisor who has left is not rated.
  if (!supervisor || supervisor.isActive === false) return null;
  return { ...due, supervisorId, supervisorName: String(supervisor.name || "") };
}

export async function saveSurvey(role: SurveyRole, person: Person, body: { month?: unknown; scores?: unknown; comment?: unknown }) {
  const answer = validateAnswer(role, body);
  if (!answer) return { error: "INCOMPLETE" as const };
  const due = await dueSurvey(role, person);
  if (!due || due.month !== body.month) return { error: "NOT_DUE" as const };
  const ref = answers().doc(answerId(role, person.id, due.month));
  const record: SurveyAnswer = {
    role, personId: person.id, personName: String(person.name || ""), supervisorId: due.supervisorId,
    month: due.month, ...answer, createdAt: new Date().toISOString(),
  };
  // One answer a month: a double click or a second tab never replaces the first.
  return adminDb.runTransaction(async (tx) => {
    if ((await tx.get(ref)).exists) return { error: "NOT_DUE" as const };
    tx.set(ref, record);
    return { ok: true as const };
  });
}

/** For the administration: the month's answers and who has not answered yet. */
export async function surveyReport(month: string, today = riyadhToday()) {
  const [answersSnap, traineesSnap, supervisorsSnap, assignmentsSnap] = await Promise.all([
    answers().where("month", "==", month).get(),
    adminDb.collection("trainees").get(),
    adminDb.collection("supervisors").get(),
    adminDb.collection("assignments").get(),
  ]);
  const rows = answersSnap.docs.map((d) => d.data() as SurveyAnswer);
  const answered = new Set(rows.map((r) => `${r.role}_${r.personId}`));
  const supervisors = new Map<string, Person>(supervisorsSnap.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
  const assignments = new Map<string, any[]>();
  for (const d of assignmentsSnap.docs) assignments.set(d.data().traineeId, [...(assignments.get(d.data().traineeId) || []), d.data()]);
  const trainees = traineesSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as Person).filter(inService);
  const withTrainees = new Set(trainees.map((t) => t.currentSupervisorId));

  const missingTrainees = trainees
    .filter((t) => !answered.has(`trainee_${t.id}`) && startedInTime(startOf("trainee", t), month))
    .map((t) => ({ id: t.id, name: String(t.name || t.id), onLeave: leaveActive(t.leave, today), supervisorId: supervisorForMonth(t.currentSupervisorId, assignments.get(t.id) || [], month) }))
    .filter((t) => supervisors.has(t.supervisorId) && supervisors.get(t.supervisorId)!.isActive !== false);
  const missingSupervisors = [...supervisors.values()]
    .filter((s) => s.isActive !== false && !s.isDemo && offersSupervision(s) && withTrainees.has(s.id) && !answered.has(`supervisor_${s.id}`) && startedInTime(startOf("supervisor", s), month))
    .map((s) => ({ id: s.id, name: String(s.name || s.id), onLeave: leaveActive(s.leave, today) }));
  const names = Object.fromEntries([...supervisors.values()].map((s) => [s.id, String(s.name || s.id)]));
  return { rows, missingTrainees, missingSupervisors, names };
}
