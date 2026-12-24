import "server-only";

import { adminDb } from "@/lib/firebase/admin";
import { logActivity } from "@/lib/activityLog";
import { sendSupervisionAppointmentEmail } from "@/lib/email/emailService";
import { resolveLifecycleStage } from "@/lib/lifecycle/stages";
import { addDays, arabicDay, leaveOpen, returnReminderDue, riyadhToday, validateLeave } from "@/lib/trainee/leave";
import { leavePeriod, validateRequest, type SupervisorLeave, type SupervisorLeaveRequest } from "./leave";

const requests = () => adminDb.collection("supervisorLeaveRequests");
const PORTAL = { path: "/ar/supervisor-dashboard?section=leave", button: "فتح الإجازات" };
const clean = (v: unknown, max = 500) => String(v ?? "").trim().slice(0, max);
const asRequest = (d: FirebaseFirestore.DocumentSnapshot) => ({ id: d.id, ...d.data() }) as SupervisorLeaveRequest;
const newestFirst = (a: SupervisorLeaveRequest, b: SupervisorLeaveRequest) => b.createdAt.localeCompare(a.createdAt);

export async function supervisorRequests(supervisorId: string) {
  return (await requests().where("supervisorId", "==", supervisorId).get()).docs.map(asRequest).sort(newestFirst);
}

export async function allRequests() {
  return (await requests().orderBy("createdAt", "desc").limit(200).get()).docs.map(asRequest);
}

/** What is already booked on the supervisor inside the dates. The leave cancels none of it. */
export async function bookedDuring(supervisorId: string, from: string, until: string) {
  const inside = (d: unknown) => String(d) >= from && String(d) < until;
  const [sessions, interviews, competency] = await Promise.all([
    adminDb.collection("supervisionAppointments").where("supervisorId", "==", supervisorId).get(),
    adminDb.collection("bookings").where("supervisorId", "==", supervisorId).get(),
    adminDb.collection("competencySlots").where("supervisorId", "==", supervisorId).get(),
  ]);
  return {
    sessions: sessions.docs.filter((d) => d.data().status === "scheduled" && inside(d.data().date)).length,
    interviews: interviews.docs.filter((d) => d.data().status === "confirmed" && inside(d.data().date)).length
      + competency.docs.filter((d) => d.data().bookedBy && inside(String(d.data().at).slice(0, 10))).length,
  };
}

/** Trainees in service with this supervisor: the ones told about the leave. */
async function activeTrainees(supervisorId: string) {
  const snap = await adminDb.collection("trainees").where("currentSupervisorId", "==", supervisorId).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as { id: string; name?: string; email?: string; isDemo?: boolean })
    .filter((t) => !t.isDemo && resolveLifecycleStage(t) === "active_service");
}
export const activeTraineeCount = async (supervisorId: string) => (await activeTrainees(supervisorId)).length;

export async function submitRequest(supervisor: { id: string; name: string }, input: Record<string, string>) {
  const today = riyadhToday();
  const valid = validateRequest(input, today);
  if ("error" in valid) return valid;
  const ref = requests().doc();
  return adminDb.runTransaction(async (tx) => {
    const [mine, sup] = await Promise.all([
      tx.get(requests().where("supervisorId", "==", supervisor.id)),
      tx.get(adminDb.collection("supervisors").doc(supervisor.id)),
    ]);
    if (mine.docs.some((d) => d.data().status === "pending")) return { error: "PENDING_EXISTS" as const };
    if (leaveOpen(sup.data()?.leave, today)) return { error: "LEAVE_EXISTS" as const };
    tx.set(ref, { ...valid, supervisorId: supervisor.id, supervisorName: supervisor.name, status: "pending", adminNote: "", createdAt: new Date().toISOString() });
    return { success: true as const, id: ref.id };
  });
}

export async function cancelRequest(supervisorId: string, id: string) {
  const ref = requests().doc(id);
  return adminDb.runTransaction(async (tx) => {
    const r = (await tx.get(ref)).data();
    if (!r || r.supervisorId !== supervisorId) return { error: "NOT_FOUND" as const };
    if (r.status !== "pending") return { error: "NOT_PENDING" as const };
    tx.update(ref, { status: "cancelled", decidedAt: new Date().toISOString() });
    return { success: true as const };
  });
}

const notice = (data: Record<string, unknown>) =>
  adminDb.collection("notifications").add({ read: false, createdAt: new Date().toISOString(), ...data });

/** Sends every message, and logs the ones that fail instead of failing the saved decision. */
async function deliver(jobs: Promise<unknown>[]) {
  for (const r of await Promise.allSettled(jobs)) if (r.status === "rejected") console.error("[supervisor-leave] notice", r.reason);
}

export async function decideRequest(id: string, decision: "approved" | "rejected", actor: string, input: { adminNote?: unknown; traineeNote?: unknown }) {
  const today = riyadhToday();
  const at = new Date().toISOString();
  const adminNote = clean(input.adminNote), traineeNote = clean(input.traineeNote);
  const ref = requests().doc(id);
  const result = await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { error: "NOT_FOUND" as const };
    const request = asRequest(snap);
    if (request.status !== "pending") return { error: "NOT_PENDING" as const };
    const supRef = adminDb.collection("supervisors").doc(request.supervisorId);
    const sup = (await tx.get(supRef)).data();
    if (!sup) return { error: "NOT_FOUND" as const };
    if (decision === "rejected") {
      tx.update(ref, { status: "rejected", adminNote, decidedAt: at, decidedBy: actor });
      return { request, sup };
    }
    // Approved after its start date: it runs from today.
    const dates = validateLeave({ from: request.from < today ? today : request.from, until: request.until }, today);
    if ("error" in dates) return { error: "DATES_PASSED" as const };
    if (leaveOpen(sup.leave, today)) return { error: "LEAVE_EXISTS" as const };
    const leave: SupervisorLeave = { ...dates, setAt: at, requestId: id };
    tx.update(supRef, { leave, updatedAt: at });
    tx.update(ref, { status: "approved", ...dates, adminNote, traineeNote, decidedAt: at, decidedBy: actor });
    return { request: { ...request, ...dates }, sup };
  });
  if ("error" in result) return result;

  const { request, sup } = result;
  const name = String(sup.name || request.supervisorName);
  const period = leavePeriod(request.from, request.until);
  const back = arabicDay(request.until);
  const approved = decision === "approved";
  await logActivity({ type: approved ? "supervisor_leave_approved" : "supervisor_leave_rejected", message: approved ? `اعتمدت الإدارة إجازة ${name} حتى ${request.until}` : `رفضت الإدارة طلب إجازة ${name}`, supervisorId: request.supervisorId, meta: { requestId: id, from: request.from, until: request.until } });
  // No emails go to a withdrawn supervisor or to their trainees.
  if (sup.isActive === false) return { success: true as const, trainees: 0 };

  const title = approved ? "تم اعتماد إجازتك" : "لم يُعتمد طلب إجازتك";
  const jobs: Promise<unknown>[] = [
    notice({ targetType: "supervisor", supervisorId: request.supervisorId, type: "supervisor_leave", title, message: approved ? `إجازتك ${period}، وعودتك ${back}.` : `طلب الإجازة ${period} لم يُعتمد.${adminNote ? ` ملاحظة الإدارة: ${adminNote}` : ""}` }),
  ];
  if (sup.email) jobs.push(sendSupervisionAppointmentEmail({
    to: String(sup.email), subject: title, title: `مرحبًا ${name}`,
    lines: [
      ...(approved ? [`اعتمدنا إجازتك ${period}.`, `موعد عودتك ${back}، وسنذكّرك قبلها بيوم.`, "الحجز عليك متوقف في أيام الإجازة. الجلسات والمقابلات المحجوزة قبلها باقية، فراجعها من التقويم."] : [`طلب إجازتك ${period} لم يُعتمد.`]),
      ...(adminNote ? [`ملاحظة الإدارة: ${adminNote}`] : []),
    ], ...PORTAL,
  }));
  const trainees = approved ? await activeTrainees(request.supervisorId) : [];
  for (const t of trainees) {
    const text = `مشرفك ${name} في إجازة ${period}، والعودة ${back}.`;
    jobs.push(notice({ targetType: "trainee", traineeId: t.id, type: "supervisor_leave", title: "إجازة مشرفك", message: `${text}${traineeNote ? ` ${traineeNote}` : ""}` }));
    if (t.email) jobs.push(sendSupervisionAppointmentEmail({
      to: t.email, subject: "إجازة مشرفك", title: `مرحبًا ${t.name || ""}`.trim(),
      lines: [text, "تقدر تكمل تسجيل ساعاتك كالمعتاد خلال هذه الفترة.", ...(traineeNote ? [traineeNote] : [])],
      path: "/ar/trainee-dashboard", button: "فتح لوحتي",
    }));
  }
  await deliver(jobs);
  return { success: true as const, trainees: trainees.length };
}

/** Ends an approved leave before its return date (or cancels one that has not started). */
export async function endLeave(id: string, actor: string) {
  const today = riyadhToday();
  const at = new Date().toISOString();
  const ref = requests().doc(id);
  const result = await adminDb.runTransaction(async (tx) => {
    const request = (await tx.get(ref)).data();
    if (!request) return { error: "NOT_FOUND" as const };
    const supRef = adminDb.collection("supervisors").doc(request.supervisorId);
    const sup = (await tx.get(supRef)).data();
    const leave = sup?.leave as SupervisorLeave | undefined;
    if (!sup || leave?.requestId !== id || !leaveOpen(leave, today)) return { error: "NO_ACTIVE_LEAVE" as const };
    tx.update(supRef, { "leave.endedAt": at, updatedAt: at });
    tx.update(ref, { endedAt: at, endedBy: actor });
    return { sup, supervisorId: String(request.supervisorId) };
  });
  if ("error" in result) return result;
  const { sup, supervisorId } = result;
  await logActivity({ type: "supervisor_leave_ended", message: `أنهت الإدارة إجازة ${sup.name || ""} قبل موعدها`, supervisorId, meta: { requestId: id } });
  if (sup.isActive === false) return { success: true as const };
  const trainees = await activeTrainees(supervisorId);
  await deliver([
    notice({ targetType: "supervisor", supervisorId, type: "supervisor_leave", title: "انتهت إجازتك", message: "أنهت الإدارة إجازتك قبل موعدها، وعاد الحجز عليك." }),
    ...trainees.map((t) => notice({ targetType: "trainee", traineeId: t.id, type: "supervisor_leave", title: "عودة مشرفك", message: `انتهت إجازة مشرفك ${sup.name || ""}، وعاد الحجز كالمعتاد.` })),
  ]);
  return { success: true as const };
}

/** Daily job: reminds the supervisor the day before they are back. */
export async function runSupervisorLeaveReminders(now = new Date()) {
  const today = riyadhToday(now);
  const tomorrow = addDays(today, 1);
  const snap = await adminDb.collection("supervisors").where("leave.until", "==", tomorrow).get();
  let sent = 0;
  for (const doc of snap.docs) {
    const sup = doc.data();
    if (sup.isActive === false || sup.isDemo || !returnReminderDue(sup.leave, today)) continue;
    try {
      const back = arabicDay(tomorrow);
      await notice({ targetType: "supervisor", supervisorId: doc.id, type: "supervisor_leave_return", title: "عودتك غدًا", message: `تنتهي إجازتك وتعود غدًا ${back}.` });
      if (sup.email) await sendSupervisionAppointmentEmail({ to: String(sup.email), subject: "تذكير: عودتك من الإجازة غدًا", title: `مرحبًا ${sup.name || ""}`.trim(), lines: [`تنتهي إجازتك ونرحّب بعودتك غدًا ${back}.`, "راجع الساعات التي أرسلها متدربوك خلال غيابك."], path: "/ar/supervisor-dashboard", button: "فتح لوحتي" });
      await doc.ref.update({ "leave.reminderSentFor": tomorrow });
      sent += 1;
    } catch (error) {
      console.error("[supervisor-leave] reminder", doc.id, error);
    }
  }
  return { sent };
}
