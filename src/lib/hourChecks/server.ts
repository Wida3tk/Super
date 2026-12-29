import "server-only";
import { adminDb } from "@/lib/firebase/admin";
import { syncTraineeFieldworkTotals } from "@/lib/fieldwork/syncTotals";
import { auditHours, isWork, rowPrint, type ExistingHour } from "@/lib/hoursAgent/plan";
import { reverseSessionFromSnapshot } from "@/lib/supervision/sessionAccounting";
import { riyadhToday } from "@/lib/trainee/leave";
import { correctedFields, hourChecks, type CheckRow, type Correction, type HourCheck } from "./checks";

/**
 * «جلسات تحتاج تأكيدك»: the supervisor's answer about a doubtful session counts at once.
 * Nothing is deleted. Every answer keeps the earlier values, so the administration can undo it.
 */
export const AUDIT_ID = "system-audit";
const ANSWERS = "hourAnswers";
const activityRef = (id: string) => adminDb.collection("fieldworkActivities").doc(id);
const traineeRef = (id: string) => adminDb.collection("trainees").doc(id);
const FIELDS = ["traineeId", "supervisorId", "sessionId", "date", "startTime", "endTime", "duration", "activityType", "format", "status", "description"];

type Counters = { individual: number; group: number };
type Answer = {
  status: "active" | "undone"; action: "confirm" | "exclude" | "correct";
  traineeId: string; traineeName: string; supervisorId: string; supervisorName: string; summary: string; createdAt: string;
  prints?: string[]; note?: string;
  rows?: { id: string; traineeId: string; before: Record<string, unknown> }[];
  months?: string[];
  session?: { id: string; type: "individual" | "group"; duration: number; month: string };
  /** What was taken from (negative) or added to each trainee's session counters. */
  counters?: Record<string, Counters>;
};
export type AnswerView = Pick<Answer, "action" | "traineeId" | "traineeName" | "supervisorName" | "summary" | "createdAt"> & { id: string; note: string };

const rowOf = (doc: FirebaseFirestore.DocumentSnapshot): CheckRow => {
  const d = doc.data() || {};
  return {
    id: doc.id, date: String(d.date || "").slice(0, 10), startTime: d.startTime || "", endTime: d.endTime || "", duration: Number(d.duration || 0),
    activityType: String(d.activityType || ""), format: d.format || null, status: String(d.status || ""),
    sessionId: d.sessionId || "", supervisorId: String(d.supervisorId || ""), description: String(d.description || "").slice(0, 200),
  };
};
const isSupervision = (row: { activityType: string }) => row.activityType.startsWith("supervision_");

const describe = (row: { date: string; startTime?: string; endTime?: string; duration: number; activityType: string; format?: string | null }) => {
  const kind = isSupervision(row) ? `إشراف ${row.format === "group" ? "جماعي" : "فردي"}` : row.activityType === "direct" ? "ساعات مباشرة" : "ساعات غير مباشرة";
  return `${row.date} · ${kind}${row.startTime && row.endTime ? ` من ${row.startTime} إلى ${row.endTime}` : ""} · ${row.duration} ساعة`;
};

/** What the administration's list shows for one trainee's recorded hours. */
export function systemReview(trainee: { id: string; name: string }, rows: ExistingHour[], today: string, confirmed: string[][] = []) {
  return auditHours(rows, today, confirmed).map((item) => ({ ...item, key: `${trainee.id}_system_${item.key}`, traineeId: trainee.id, traineeName: trainee.name }));
}

export async function confirmedRows() {
  const snap = await adminDb.collection(ANSWERS).where("action", "==", "confirm").where("status", "==", "active").get();
  const map = new Map<string, string[][]>();
  for (const doc of snap.docs) {
    const answer = doc.data() as Answer;
    map.set(answer.traineeId, [...(map.get(answer.traineeId) || []), answer.prints || []]);
  }
  return map;
}

/** Months nobody but the administration may change: locked ones, and supervision certified as prior credit. */
async function closedMonths(tx: { get(query: FirebaseFirestore.Query): Promise<FirebaseFirestore.QuerySnapshot> }, traineeId: string) {
  const [approvals, credits, pending] = await Promise.all(["monthlyApprovals", "priorSupervisionCredits", "supervisionReconciliations"]
    .map((name) => tx.get(adminDb.collection(name).where("traineeId", "==", traineeId))));
  return {
    locked: new Set(approvals.docs.map((d) => d.data()).filter((d) => d.locked).map((d) => String(d.month))),
    credited: new Set([
      ...credits.docs.map((d) => d.data()).filter((d) => d.status === "approved").map((d) => String(d.month)),
      ...pending.docs.map((d) => d.data()).filter((d) => d.status === "pending").map((d) => String(d.candidate?.date || "").slice(0, 7)),
    ]),
  };
}
type Closed = Awaited<ReturnType<typeof closedMonths>>;
const isClosed = (closed: Closed, supervision: boolean, month: string) => closed.locked.has(month) || (supervision && closed.credited.has(month));

/** The questions this supervisor can answer: the work hours, and the supervision they recorded themselves. */
function questionsFor(supervisorId: string, rows: CheckRow[], confirmed: string[][], closed: Closed) {
  return hourChecks(rows.filter((row) => isWork(row.activityType) || (isSupervision(row) && row.supervisorId === supervisorId)), confirmed)
    .filter((check) => !isClosed(closed, isSupervision(check.rows[0]), check.date.slice(0, 7)));
}

export type TraineeChecks = { traineeId: string; traineeName: string; checks: HourCheck[] };

export async function checksForSupervisor(supervisorId: string): Promise<TraineeChecks[]> {
  const [trainees, confirmed] = await Promise.all([
    adminDb.collection("trainees").where("currentSupervisorId", "==", supervisorId).where("status", "==", "active").select("name").get(),
    confirmedRows(),
  ]);
  const plain = { get: (query: FirebaseFirestore.Query) => query.get() };
  const list = await Promise.all(trainees.docs.map(async (doc) => {
    const activities = await adminDb.collection("fieldworkActivities").where("traineeId", "==", doc.id).where("status", "==", "approved").select(...FIELDS).get();
    const rows = activities.docs.map(rowOf);
    const mine = confirmed.get(doc.id) || [];
    // The closed months matter only for a trainee with something to ask about.
    if (!hourChecks(rows, mine).length) return null;
    return { traineeId: doc.id, traineeName: String(doc.data().name || ""), checks: questionsFor(supervisorId, rows, mine, await closedMonths(plain, doc.id)) };
  }));
  return list.filter((item): item is TraineeChecks => !!item?.checks.length).sort((a, b) => a.traineeName.localeCompare(b.traineeName, "ar"));
}

const REASONS: Record<string, string> = { repeat: "مكررة", not_held: "لم تُعقد" };
export type AnswerInput = { traineeId: string; key: string; action: string; rowId?: string; reason?: string; correction?: Correction };

class Refused extends Error {}
const months = (dates: string[]) => [...new Set(dates.map((date) => date.slice(0, 7)))];

/** Moves the session counters of a trainee by a signed change, never below zero; returns what was applied. */
function moveCounters(tx: FirebaseFirestore.Transaction, doc: FirebaseFirestore.DocumentSnapshot, change: Counters, updatedAt: string): Counters {
  const d = doc.data() || {};
  const before = { individual: Number(d.totalIndividualHours || 0), group: Number(d.totalGroupHours || 0) };
  const after = { individual: Math.max(0, before.individual + change.individual), group: Math.max(0, before.group + change.group) };
  tx.update(doc.ref, { totalIndividualHours: after.individual, totalGroupHours: after.group, totalSupervisionSessionHours: after.individual + after.group, updatedAt });
  return { individual: after.individual - before.individual, group: after.group - before.group };
}
const hoursAs = (format: unknown, hours: number): Counters => format === "group" ? { individual: 0, group: hours } : { individual: hours, group: 0 };

/** Saves the answer; returns an error code or null. */
export async function answerCheck(supervisor: { id: string; name?: string }, input: AnswerInput): Promise<string | null> {
  const now = new Date().toISOString();
  const today = riyadhToday();
  const answerRef = adminDb.collection(ANSWERS).doc();
  let touched: string[];
  try {
    touched = await adminDb.runTransaction(async (tx) => {
      const [trainee, activities, answers, closed] = await Promise.all([
        tx.get(traineeRef(input.traineeId)),
        tx.get(adminDb.collection("fieldworkActivities").where("traineeId", "==", input.traineeId)),
        tx.get(adminDb.collection(ANSWERS).where("traineeId", "==", input.traineeId)),
        closedMonths(tx, input.traineeId),
      ]);
      if (!trainee.exists || trainee.data()?.currentSupervisorId !== supervisor.id) throw new Refused("FORBIDDEN");
      const confirmed = answers.docs.map((d) => d.data() as Answer).filter((a) => a.action === "confirm" && a.status === "active").map((a) => a.prints || []);
      // The question is rebuilt from the stored rows, so an answer to an outdated screen is refused.
      const check = questionsFor(supervisor.id, activities.docs.map(rowOf), confirmed, closed).find((item) => item.key === input.key);
      if (!check) throw new Refused("CHANGED");
      const base = { status: "active" as const, traineeId: trainee.id, traineeName: String(trainee.data()?.name || ""), supervisorId: supervisor.id, supervisorName: supervisor.name || "", createdAt: now };
      const save = (answer: Omit<Answer, keyof typeof base>) => tx.create(answerRef, { ...base, ...answer });

      if (input.action === "confirm") {
        save({ action: "confirm", prints: check.rows.map(rowPrint), summary: check.rows.map(describe).join("، ") });
        return [trainee.id];
      }
      const row = check.rows.find((item) => item.id === input.rowId);
      if (!row) throw new Refused("CHANGED");
      const stored = activities.docs.find((doc) => doc.id === row.id)!.data();
      const mark = { reviewedAt: now, reviewedBy: supervisor.id, updatedAt: now, supervisorAnswer: answerRef.id };
      const keep = (data: Record<string, unknown>, names: string[]) =>
        Object.fromEntries([...names, "reviewerNote", "reviewedAt", "reviewedBy", "supervisorAnswer"].map((name) => [name, data[name] ?? null]));

      if (input.action === "correct") {
        if (row.sessionId) throw new Refused("PLATFORM_SESSION");
        const fields = correctedFields(row, input.correction || { date: "" }, today);
        if (!fields) throw new Refused("INVALID_DATA");
        if (isClosed(closed, isSupervision(row), fields.month)) throw new Refused("MONTH_LOCKED");
        const next = { ...row, ...fields };
        if (rowPrint(next) === rowPrint(row)) throw new Refused("SAME");
        tx.update(activityRef(row.id), { ...fields, ...mark, reviewerNote: "صحّحها المشرف" });
        let counters: Answer["counters"];
        if (isSupervision(row)) {
          const [out, into] = [hoursAs(row.format, -row.duration), hoursAs(next.format, next.duration)];
          counters = { [trainee.id]: moveCounters(tx, trainee, { individual: out.individual + into.individual, group: out.group + into.group }, now) };
        }
        save({ action: "correct", summary: describe(row), note: `صارت ${describe(next)}`, months: months([row.date, fields.date]),
          rows: [{ id: row.id, traineeId: trainee.id, before: keep(stored, Object.keys(fields)) }], ...(counters ? { counters } : {}) });
        return [trainee.id];
      }

      const reason = REASONS[input.reason || ""];
      if (input.action !== "exclude" || !reason) throw new Refused("INVALID_DATA");
      const excluded = { ...mark, status: "rejected", reviewerNote: `استبعدها المشرف: ${reason}` };
      const session = row.sessionId ? await tx.get(adminDb.collection("sessions").doc(row.sessionId)) : null;
      if (!session?.exists || session.data()?.deleted) {
        tx.update(activityRef(row.id), excluded);
        const counters = isSupervision(row) ? { [trainee.id]: moveCounters(tx, trainee, hoursAs(row.format, -row.duration), now) } : undefined;
        save({ action: "exclude", summary: describe(row), note: reason, months: months([row.date]), rows: [{ id: row.id, traineeId: trainee.id, before: keep(stored, ["status"]) }], ...(counters ? { counters } : {}) });
        return [trainee.id];
      }

      // A session recorded on the platform is one meeting: it leaves every trainee who was in it.
      const data = session.data()!;
      if (data.supervisorId !== supervisor.id) throw new Refused("FORBIDDEN");
      const ids: string[] = [...new Set((data.traineeIds || []) as string[])];
      const month = String(data.month || row.date.slice(0, 7));
      const type = data.type === "group" ? "group" : "individual";
      const duration = Number(data.duration) || row.duration;
      const [people, rows, snapshots, others] = await Promise.all([
        Promise.all(ids.map((id) => tx.get(traineeRef(id)))),
        Promise.all(ids.map((id) => tx.get(activityRef(`session_${session.id}_${id}`)))),
        Promise.all(ids.map((id) => tx.get(adminDb.collection("monthlySnapshots").doc(`${supervisor.id}_${id}_${month}`)))),
        Promise.all(ids.map((id) => closedMonths(tx, id))),
      ]);
      if (others.some((item) => isClosed(item, true, month))) throw new Refused("MONTH_LOCKED");
      const counters: Record<string, Counters> = {};
      people.forEach((person) => { if (person.exists) counters[person.id] = moveCounters(tx, person, hoursAs(type, -duration), now); });
      const live = rows.filter((doc) => doc.exists && doc.data()?.status === "approved");
      live.forEach((doc) => tx.update(doc.ref, excluded));
      snapshots.forEach((doc) => { if (doc.exists) tx.update(doc.ref, { ...reverseSessionFromSnapshot(doc.data() || {}, type, duration), updatedAt: now }); });
      tx.update(session.ref, { deleted: true, deletedAt: now, deletedBy: supervisor.id });
      save({ action: "exclude", summary: describe(row), note: ids.length > 1 ? `${reason}، جلسة مشتركة لعدد ${ids.length} من المتدربين` : reason, months: [month], counters,
        session: { id: session.id, type, duration, month },
        rows: live.map((doc) => ({ id: doc.id, traineeId: String(doc.data()!.traineeId), before: keep(doc.data()!, ["status"]) })) });
      return people.filter((person) => person.exists).map((person) => person.id);
    });
  } catch (error) {
    if (error instanceof Refused) return error.message;
    throw error;
  }
  await refresh(touched, input.action !== "confirm");
  return null;
}

/** Brings the totals and the administration's list in line with the rows that were just changed. */
async function refresh(traineeIds: string[], totals: boolean) {
  for (const id of traineeIds) {
    if (totals) await syncTraineeFieldworkTotals(id);
    try {
      const [trainee, activities, confirmed] = await Promise.all([
        traineeRef(id).get(), adminDb.collection("fieldworkActivities").where("traineeId", "==", id).select(...FIELDS).get(), confirmedRows(),
      ]);
      const items = trainee.data()?.lifecycleStage === "active_service"
        ? systemReview({ id, name: String(trainee.data()?.name || "") }, activities.docs.map(rowOf), riyadhToday(), confirmed.get(id)) : [];
      const ref = adminDb.collection("hoursAgentFiles").doc(AUDIT_ID);
      await adminDb.runTransaction(async (tx) => {
        const audit = await tx.get(ref);
        if (audit.exists) tx.update(ref, { review: [...(audit.data()?.review || []).filter((item: { traineeId: string }) => item.traineeId !== id), ...items] });
      });
    } catch (error) {
      // The answer is saved; the daily run rebuilds this list anyway.
      console.error("[hour-checks] list not refreshed", id, error);
    }
  }
}

export async function recentAnswers(): Promise<AnswerView[]> {
  const snap = await adminDb.collection(ANSWERS).orderBy("createdAt", "desc").limit(200).get();
  return snap.docs.map((doc) => ({ id: doc.id, ...(doc.data() as Answer) })).filter((a) => a.status === "active")
    .map(({ id, action, traineeId, traineeName, supervisorName, summary, note, createdAt }) => ({ id, action, traineeId, traineeName, supervisorName, summary, note: note || "", createdAt }));
}

/** The administration takes an answer back: the earlier values return and the question opens again. */
export async function undoAnswer(id: string, by: string): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) return "NOT_FOUND";
  const ref = adminDb.collection(ANSWERS).doc(id);
  const now = new Date().toISOString();
  let touched: string[];
  let changed = false;
  try {
    touched = await adminDb.runTransaction(async (tx) => {
      const answer = (await tx.get(ref)).data() as Answer | undefined;
      if (!answer || answer.status !== "active") throw new Refused("NOT_FOUND");
      const rows = answer.rows || [];
      const ids = [...new Set([answer.traineeId, ...rows.map((row) => row.traineeId), ...Object.keys(answer.counters || {})])];
      const { session } = answer;
      const [docs, people, closed, snapshots] = await Promise.all([
        Promise.all(rows.map((row) => tx.get(activityRef(row.id)))),
        Promise.all(ids.map((item) => tx.get(traineeRef(item)))),
        Promise.all(ids.map((item) => closedMonths(tx, item))),
        Promise.all(session ? ids.map((item) => tx.get(adminDb.collection("monthlySnapshots").doc(`${answer.supervisorId}_${item}_${session.month}`))) : []),
      ]);
      // Something later touched the row, so restoring the old values would lose that change.
      if (docs.some((doc) => doc.data()?.supervisorAnswer !== id || doc.data()?.updatedAt !== answer.createdAt)) throw new Refused("CHANGED");
      const supervision = !!answer.counters;
      if ((answer.months || []).some((month) => closed.some((item) => isClosed(item, supervision, month)))) throw new Refused("MONTH_LOCKED");
      rows.forEach((row) => tx.update(activityRef(row.id), { ...row.before, updatedAt: now }));
      people.forEach((person) => {
        const moved = answer.counters?.[person.id];
        if (person.exists && moved) moveCounters(tx, person, { individual: -moved.individual, group: -moved.group }, now);
      });
      if (session) {
        tx.update(adminDb.collection("sessions").doc(session.id), { deleted: false, deletedAt: null, deletedBy: null });
        snapshots.forEach((doc) => {
          if (doc.exists) tx.update(doc.ref, { ...reverseSessionFromSnapshot(doc.data() || {}, session.type, -session.duration), updatedAt: now });
        });
      }
      tx.update(ref, { status: "undone", undoneAt: now, undoneBy: by });
      changed = rows.length > 0;
      return ids;
    });
  } catch (error) {
    if (error instanceof Refused) return error.message;
    throw error;
  }
  await refresh(touched, changed);
  return null;
}
