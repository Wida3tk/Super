import "server-only";

import { adminDb } from "@/lib/firebase/admin";
import { logActivity } from "@/lib/activityLog";
import { sendSupervisionAppointmentEmail } from "@/lib/email/emailService";
import { addDays, arabicDay, leaveActive, returnReminderDue, riyadhToday, validateLeave, type TraineeLeave } from "./leave";

type Party = { trainee: Record<string, any>; supervisor: Record<string, any> | null; supervisorId: string };

async function parties(traineeId: string): Promise<(Party & { ref: FirebaseFirestore.DocumentReference }) | null> {
  const ref = adminDb.collection("trainees").doc(traineeId);
  const snap = await ref.get();
  if (!snap.exists) return null;
  const trainee = snap.data()!;
  const supervisorId = String(trainee.currentSupervisorId || "");
  const supervisor = supervisorId ? (await adminDb.collection("supervisors").doc(supervisorId).get()).data() || null : null;
  return { ref, trainee, supervisor, supervisorId };
}

/** No emails go to a withdrawn supervisor or to their trainees. */
const emailsAllowed = (p: Party) => !p.supervisor || p.supervisor.isActive !== false;

async function notify(p: Party & { traineeId: string }, kind: string, trainee: { title: string; message: string }, supervisor: { title: string; message: string }) {
  const at = new Date().toISOString();
  const writes = [adminDb.collection("notifications").add({ targetType: "trainee", traineeId: p.traineeId, read: false, type: kind, ...trainee, createdAt: at })];
  if (p.supervisorId) writes.push(adminDb.collection("notifications").add({ targetType: "supervisor", supervisorId: p.supervisorId, traineeId: p.traineeId, read: false, type: kind, ...supervisor, createdAt: at }));
  await Promise.all(writes);
}

async function email(p: Party, trainee: { subject: string; title: string; lines: string[] }, supervisor: { subject: string; title: string; lines: string[] }) {
  if (!emailsAllowed(p)) return;
  const jobs: Promise<void>[] = [];
  if (p.trainee.email) jobs.push(sendSupervisionAppointmentEmail({ to: p.trainee.email, ...trainee, path: "/ar/trainee-dashboard", button: "فتح لوحتي" }));
  if (p.supervisor?.email) jobs.push(sendSupervisionAppointmentEmail({ to: p.supervisor.email, ...supervisor, path: "/ar/supervisor-dashboard?section=trainees", button: "فتح قائمة المتدربين" }));
  const results = await Promise.allSettled(jobs);
  results.forEach((r) => { if (r.status === "rejected") console.error("[trainee-leave] email", r.reason); });
}

export async function setTraineeLeave(traineeId: string, input: { from?: string; until?: string; reason?: string }) {
  const today = riyadhToday();
  const dates = validateLeave(input, today);
  if ("error" in dates) return dates;
  const p = await parties(traineeId);
  if (!p) return { error: "NOT_FOUND" as const };
  const reason = String(input.reason || "").trim().slice(0, 300);
  const leave: TraineeLeave = { ...dates, ...(reason ? { reason } : {}), setAt: new Date().toISOString() };
  await p.ref.update({ leave, updatedAt: leave.setAt });
  await logActivity({ type: "trainee_leave_set", message: `سجّل المرشد الأكاديمي إجازة للمتدرب حتى ${dates.until}`, traineeId, meta: { ...dates, reason } });

  await announceTraineeLeave(traineeId, leave, p);
  return { success: true as const, leave };
}

/** Tells the trainee and the supervisor about a leave that was just saved. */
export async function announceTraineeLeave(traineeId: string, dates: Pick<TraineeLeave, "from" | "until">, known?: Party) {
  const p = known || (await parties(traineeId));
  if (!p) return;
  const today = riyadhToday();
  const name = String(p.trainee.name || "المتدرب");
  const startsToday = dates.from === today;
  const period = startsToday ? `من اليوم حتى ${arabicDay(addDays(dates.until, -1))}` : `من ${arabicDay(dates.from)} حتى ${arabicDay(addDays(dates.until, -1))}`;
  const back = arabicDay(dates.until);
  const ctx = { ...p, traineeId };
  await notify(ctx, "trainee_leave",
    { title: "تم تسجيل إجازتك", message: `إجازتك ${period}، وعودتك ${back}.` },
    { title: `${name} في إجازة`, message: `${name} في إجازة ${period}، وعودته ${back}.` });
  await email(p,
    { subject: "تم تسجيل إجازتك", title: `مرحبًا ${name}`, lines: [`سجّلنا إجازتك ${period}.`, `موعد عودتك ${back}، وسنذكّرك قبلها بيوم.`, "خلال الإجازة تتوقف إضافة الساعات، وتعود تلقائيًا يوم عودتك. إذا رجعت قبل الموعد، أبلغ المرشد الأكاديمي من المحادثات ليفتحها لك."] },
    { subject: `${name} في إجازة`, title: `مرحبًا ${p.supervisor?.name || ""}`.trim(), lines: [`المتدرب ${name} في إجازة ${period}.`, `موعد عودته ${back}، وسنذكّرك قبلها بيوم.`] });
}

export async function endTraineeLeave(traineeId: string) {
  const p = await parties(traineeId);
  if (!p) return { error: "NOT_FOUND" as const };
  const leave = p.trainee.leave as TraineeLeave | undefined;
  const today = riyadhToday();
  if (!leave || leave.endedAt || today >= leave.until) return { error: "NO_ACTIVE_LEAVE" as const };
  const at = new Date().toISOString();
  await p.ref.update({ "leave.endedAt": at, updatedAt: at });
  const started = leaveActive(leave, today);
  await logActivity({ type: "trainee_leave_ended", message: started ? "أنهى المرشد الأكاديمي إجازة المتدرب قبل موعدها" : "ألغى المرشد الأكاديمي إجازة المتدرب", traineeId, meta: { ...leave } });
  const name = String(p.trainee.name || "المتدرب");
  await notify({ ...p, traineeId }, "trainee_leave_ended",
    { title: started ? "انتهت إجازتك" : "أُلغيت إجازتك", message: "تقدر تسجّل ساعاتك من جديد." },
    { title: started ? `${name} عاد من الإجازة` : `أُلغيت إجازة ${name}`, message: `${name} يقدر يسجّل ساعاته من جديد.` });
  return { success: true as const };
}

/** Daily job: remind the trainee and the supervisor the day before the return date. */
export async function runLeaveReminders(now = new Date()) {
  const today = riyadhToday(now);
  const tomorrow = addDays(today, 1);
  const snap = await adminDb.collection("trainees").where("leave.until", "==", tomorrow).get();
  let sent = 0;
  for (const doc of snap.docs) {
    const trainee = doc.data();
    if (trainee.isDemo || !returnReminderDue(trainee.leave, today)) continue;
    try {
      const p = await parties(doc.id);
      if (!p) continue;
      const name = String(trainee.name || "المتدرب");
      const back = arabicDay(tomorrow);
      await notify({ ...p, traineeId: doc.id }, "trainee_leave_return",
        { title: "عودتك غدًا", message: `تنتهي إجازتك وتعود غدًا ${back}.` },
        { title: `${name} يعود غدًا`, message: `تنتهي إجازة ${name} ويعود غدًا ${back}.` });
      await email(p,
        { subject: "تذكير: عودتك من الإجازة غدًا", title: `مرحبًا ${name}`, lines: [`نتمنى أنك استمتعت بإجازتك. تنتهي إجازتك ونرحّب بعودتك غدًا ${back}.`, "من الغد تقدر تسجّل ساعاتك من لوحتك كالمعتاد، وتواصل جلساتك مع مشرفك."] },
        { subject: `${name} يعود من الإجازة غدًا`, title: `مرحبًا ${p.supervisor?.name || ""}`.trim(), lines: [`تنتهي إجازة المتدرب ${name} ويعود غدًا ${back}.`, "نقترح التواصل معه لترتيب جلسة الإشراف القادمة."] });
      await doc.ref.update({ "leave.reminderSentFor": tomorrow });
      sent += 1;
    } catch (error) {
      console.error("[trainee-leave] reminder", doc.id, error);
    }
  }
  return { sent };
}
