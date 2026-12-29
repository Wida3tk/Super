import "server-only";

import { unstable_cache } from "next/cache";
import { adminDb } from "@/lib/firebase/admin";
import { offersSupervision } from "@/lib/admin/accountType";
import { leaveActive, riyadhToday } from "@/lib/trainee/leave";
import { compact, parseTargets, type IndicatorData, type Targets } from "./indicators";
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

/** For the administration: each month's answers and who has not answered yet. */
export async function surveyReports(months: string[], today = riyadhToday()) {
  const [answersSnap, traineesSnap, supervisorsSnap, assignmentsSnap] = await Promise.all([
    answers().where("month", "in", months).get(),
    adminDb.collection("trainees").get(),
    adminDb.collection("supervisors").get(),
    adminDb.collection("assignments").get(),
  ]);
  const all = answersSnap.docs.map((d) => d.data() as SurveyAnswer);
  const supervisors = new Map<string, Person>(supervisorsSnap.docs.map((d) => [d.id, { id: d.id, ...d.data() }]));
  const assignments = new Map<string, any[]>();
  for (const d of assignmentsSnap.docs) assignments.set(d.data().traineeId, [...(assignments.get(d.data().traineeId) || []), d.data()]);
  const everyone = traineesSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as Person);
  const trainees = everyone.filter(inService);
  const withTrainees = new Set(trainees.map((t) => t.currentSupervisorId));
  const names = Object.fromEntries([...supervisors.values()].map((s) => [s.id, String(s.name || s.id)]));
  const current = [...supervisors.values()].filter((s) => s.isActive !== false && !s.isDemo && offersSupervision(s) && withTrainees.has(s.id));

  const reports = months.map((month) => {
    const rows = all.filter((r) => r.month === month);
    const answered = new Set(rows.map((r) => `${r.role}_${r.personId}`));
    const missingTrainees = trainees
      .filter((t) => !answered.has(`trainee_${t.id}`) && startedInTime(startOf("trainee", t), month))
      .map((t) => ({ id: t.id, name: String(t.name || t.id), onLeave: leaveActive(t.leave, today), supervisorId: supervisorForMonth(t.currentSupervisorId, assignments.get(t.id) || [], month) }))
      .filter((t) => supervisors.has(t.supervisorId) && supervisors.get(t.supervisorId)!.isActive !== false);
    const missingSupervisors = current
      .filter((s) => !answered.has(`supervisor_${s.id}`) && startedInTime(startOf("supervisor", s), month))
      .map((s) => ({ id: s.id, name: names[s.id], onLeave: leaveActive(s.leave, today) }));
    return { month, rows, missingTrainees, missingSupervisors };
  });
  return { reports, names, supervisors: current.map((s) => ({ id: s.id, name: names[s.id] })), demoIds: everyone.filter((t) => t.isDemo).map((t) => t.id).sort() };
}

/** What the platform recorded in these months (oldest first), for the observed indicators. Kept ten minutes: it reads thousands of rows. */
export const indicatorData = unstable_cache(readIndicatorData, ["satisfaction-indicators"], { revalidate: 600 });
async function readIndicatorData(months: string[], demo: string[]): Promise<IndicatorData> {
  const demoIds = new Set(demo);
  const from = months[0], since = new Date(Date.parse(`${from}-01T00:00:00Z`) - 3 * 3600000).toISOString();
  // Hours entered in these months may belong to an earlier one.
  const [byMonth, entered, sessionsSnap, approvalsSnap, threads] = await Promise.all([
    adminDb.collection("fieldworkActivities").where("month", "in", months).get(),
    adminDb.collection("fieldworkActivities").where("createdAt", ">=", since).where("month", "<", from).get(),
    adminDb.collection("sessions").where("month", "in", months).get(),
    adminDb.collection("monthlyApprovals").where("month", "in", months).get(),
    adminDb.collection("conversations").where("kind", "==", "st").where("updatedAt", ">=", since).get(),
  ]);
  const messages = await Promise.all(threads.docs.filter((d) => !demoIds.has(d.data().traineeId)).map(async (d) =>
    (await d.ref.collection("messages").where("createdAt", ">=", since).get()).docs.map((m) => ({
      conversation: d.id, supervisorId: String(d.data().supervisorId || ""), at: String(m.data().createdAt || ""), fromTrainee: m.data().senderRole === "trainee",
    }))));
  return {
    activities: compact([...byMonth.docs, ...entered.docs].flatMap((d) => {
      const a = d.data();
      // Credit for supervision given elsewhere is not this supervisor's work.
      if (a.deletedAt || a.priorCreditId || demoIds.has(a.traineeId)) return [];
      return [{
        traineeId: String(a.traineeId), supervisorId: String(a.supervisorId || ""), month: String(a.month || ""), type: String(a.activityType || ""),
        hours: Number(a.duration) || 0, status: String(a.status || ""), createdAt: String(a.createdAt || ""), reviewedAt: String(a.reviewedAt || ""),
        imported: /^(legacy|suphrs|gap)_/.test(d.id) || Boolean(a.legacyImport || a.importGap || a.hoursAgent || a.supervisorHoursImport || a.supervisorLogImport || a.sessionId),
      }];
    })),
    messages: messages.flat(),
    approvals: approvalsSnap.docs.filter((d) => d.data().supervisorApprovedAt).map((d) => ({ traineeId: String(d.data().traineeId), month: String(d.data().month) })),
    sessions: sessionsSnap.docs.filter((d) => !d.data().deleted && !d.data().deletedAt && ["individual", "group", "absence"].includes(d.data().type))
      .map((d) => ({ supervisorId: String(d.data().supervisorId || ""), month: String(d.data().month), absence: d.data().type === "absence" })),
  };
}

const targetsDoc = () => adminDb.collection("settings").doc("satisfactionTargets");
export const readTargets = async (): Promise<Targets> => parseTargets((await targetsDoc().get()).data() || {}) || {};
export const saveTargets = (targets: Targets, by: string) => targetsDoc().set({ ...targets, updatedAt: new Date().toISOString(), updatedBy: by });
