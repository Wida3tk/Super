import { datesInRange } from "@/lib/scheduling/dateRange";
import { NextRequest, NextResponse } from "next/server";
import { awayOn, type SupervisorLeave } from "@/lib/supervisor/leave";
import { leaveOpen, riyadhToday } from "@/lib/trainee/leave";
import { adminDb } from "@/lib/firebase/admin";
import { getAuthenticatedSupervisor, getAuthenticatedTrainee } from "@/lib/auth/serverAuth";
import { sendSupervisionAppointmentEmail } from "@/lib/email/emailService";
import {
  arabicDate, durationLabel, hoursUntil, MAX_SLOTS_PER_REQUEST, overlaps, riyadhNow, slotTimes, startsAfterNow,
  timeLabel, validDate, validDuration, validMeetLink, validTime, withinBookingWindow,
  type Appointment, type Slot,
} from "@/lib/supervisionBooking/model";

export const dynamic = "force-dynamic";

const appointments = () => adminDb.collection("supervisionAppointments");
const slots = () => adminDb.collection("supervisionSlots");
const clean = (v: unknown, max = 300) => String(v ?? "").trim().slice(0, max);
const fail = (message: string, status = 400) => NextResponse.json({ error: message }, { status });
const TRAINEE_PATH = "/ar/trainee-dashboard?tab=booking";
const SUPERVISOR_PATH = "/ar/supervisor-dashboard?section=scheduling";

type Who =
  | { role: "supervisor"; id: string; name: string; email: string }
  | { role: "trainee"; id: string; name: string; email: string; supervisorId: string; active: boolean };

async function identify(as: string | null): Promise<Who | null> {
  if (as === "supervisor") {
    const s = await getAuthenticatedSupervisor();
    if (!s || (s as { accountType?: string }).accountType === "evaluator") return null;
    return { role: "supervisor", id: s.id, name: s.name, email: s.email };
  }
  if (as === "trainee") {
    const t = (await getAuthenticatedTrainee()) as (Record<string, unknown> & { id: string; name: string; email: string }) | null;
    if (!t) return null;
    return { role: "trainee", id: t.id, name: t.name, email: t.email, supervisorId: String(t.currentSupervisorId || ""), active: t.status === "active" };
  }
  return null;
}

const list = async <T,>(col: ReturnType<typeof slots>, field: string, value: string) =>
  (await col.where(field, "==", value).get()).docs.map((d) => ({ id: d.id, ...d.data() }) as T);

/** Recent and upcoming appointments, newest last; older history lives in the session log. */
const visible = (items: Appointment[]) => {
  const since = riyadhNow(new Date(Date.now() - 30 * 86400000)).date;
  return items.filter((a) => a.date >= since).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
};
const futureOpen = (items: Slot[]) =>
  items.filter((s) => s.status === "open" && startsAfterNow(s.date, s.time)).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));

async function supervisorDoc(id: string) {
  const snap = await adminDb.collection("supervisors").doc(id).get();
  return snap.exists ? (snap.data() as Record<string, unknown>) : null;
}

const when = (a: { date: string; time: string; duration: number }) => `${arabicDate(a.date)}، الساعة ${timeLabel(a.time)} (${durationLabel(a.duration)})`;

async function notify(to: string, subject: string, title: string, lines: string[], path: string, button: string) {
  if (!to) return;
  try {
    await sendSupervisionAppointmentEmail({ to, subject, title, lines, path, button });
  } catch (e) {
    console.error("[supervision-booking] email:", e);
  }
}

async function traineeNotice(traineeId: string, title: string, message: string) {
  await adminDb.collection("notifications").add({ type: "info", title, message, traineeId, targetType: "trainee", read: false, createdAt: new Date().toISOString() });
}

const leaveOf = (sup: Record<string, unknown> | null | undefined) => sup?.leave as SupervisorLeave | undefined;

/** Clashes with the supervisor's or the trainee's scheduled sessions, and the supervisor's open slots. */
async function clash(supervisorId: string, traineeId: string | null, at: { date: string; time: string; duration: number }, ignoreSlot?: string) {
  const [supAppts, supSlots, trAppts] = await Promise.all([
    list<Appointment>(appointments(), "supervisorId", supervisorId),
    list<Slot>(slots(), "supervisorId", supervisorId),
    traineeId ? list<Appointment>(appointments(), "traineeId", traineeId) : Promise.resolve([] as Appointment[]),
  ]);
  if (supAppts.some((a) => a.status === "scheduled" && overlaps(a, at))) return "يتعارض مع جلسة مجدولة للمشرف.";
  if (trAppts.some((a) => a.status === "scheduled" && overlaps(a, at))) return "يتعارض مع جلسة مجدولة للمتدرب.";
  if (supSlots.some((s) => s.id !== ignoreSlot && s.status === "open" && overlaps(s, at))) return "يتعارض مع موعد متاح عندك. احذف الموعد المتاح أولًا.";
  return null;
}

export async function GET(req: NextRequest) {
  const who = await identify(req.nextUrl.searchParams.get("as"));
  if (!who) return fail("UNAUTHORIZED", 401);

  if (who.role === "supervisor") {
    const [sup, appts, mySlots, trainees] = await Promise.all([
      supervisorDoc(who.id),
      list<Appointment>(appointments(), "supervisorId", who.id),
      list<Slot>(slots(), "supervisorId", who.id),
      adminDb.collection("trainees").where("currentSupervisorId", "==", who.id).get(),
    ]);
    return NextResponse.json({
      role: "supervisor",
      open: sup?.supervisionBookingOpen === true,
      appointments: visible(appts),
      slots: futureOpen(mySlots),
      trainees: trainees.docs
        .map((d) => ({ id: d.id, name: String(d.data().name || ""), status: d.data().status }))
        .filter((t) => t.status === "active")
        .map(({ id, name }) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name, "ar")),
    });
  }

  const sup = who.supervisorId ? await supervisorDoc(who.supervisorId) : null;
  const canBook = !!sup && sup.isActive !== false && sup.supervisionBookingOpen === true && who.active;
  const [appts, open] = await Promise.all([
    list<Appointment>(appointments(), "traineeId", who.id),
    canBook ? list<Slot>(slots(), "supervisorId", who.supervisorId) : Promise.resolve([] as Slot[]),
  ]);
  return NextResponse.json({
    role: "trainee",
    supervisorName: sup ? String(sup.name || "") : "",
    open: canBook,
    // Only the trainee's own sessions; slots carry no other trainee's details.
    appointments: visible(appts),
    // The approved leave dates explain why those days have no slots.
    leave: leaveOpen(leaveOf(sup), riyadhToday()) ? { from: leaveOf(sup)!.from, until: leaveOf(sup)!.until } : null,
    slots: futureOpen(open).filter((s) => !awayOn(leaveOf(sup), s.date)).map(({ id, date, time, duration }) => ({ id, date, time, duration })),
  });
}

export async function POST(req: NextRequest) {
  const who = await identify(req.nextUrl.searchParams.get("as"));
  if (!who) return fail("UNAUTHORIZED", 401);
  const body = await req.json().catch(() => ({}));
  const now = new Date().toISOString();

  // ---- Supervisor ----------------------------------------------------------------------------
  if (who.role === "supervisor") {
    if (body.action === "set_open") {
      await adminDb.collection("supervisors").doc(who.id).update({ supervisionBookingOpen: body.open === true, supervisionBookingUpdatedAt: now });
      return NextResponse.json({ success: true });
    }

    if (body.action === "add_slots") {
      const { from, to } = body;
      const duration = Number(body.duration);
      // `date` is the first day; `toDate` and `weekdays` repeat the same hours over a range.
      const days = datesInRange(body.date, body.toDate, body.weekdays);
      if (!days || !validTime(from) || !validTime(to) || !validDuration(duration)) return fail("أكمل التواريخ والوقت والمدة.");
      if (!days.every((d) => withinBookingWindow(d))) return fail("التاريخ بعيد جدًا.");
      if (!validMeetLink(body.meetLink)) return fail("رابط الاجتماع غير صحيح (يبدأ بـ https).");
      const leave = leaveOf(await supervisorDoc(who.id));
      const working = days.filter((d) => !awayOn(leave, d));
      if (!working.length) return fail("هذه الأيام ضمن إجازتك المعتمدة.", 409);
      const wanted = working.flatMap((date) => slotTimes(from, to, duration).filter((t) => startsAfterNow(date, t)).map((time) => ({ date, time, duration })));
      if (!wanted.length) return fail("لا توجد مواعيد قادمة في هذا النطاق.");
      if (wanted.length > MAX_SLOTS_PER_REQUEST) return fail(`الحد ${MAX_SLOTS_PER_REQUEST} موعدًا في المرة.`);
      const [appts, mine] = await Promise.all([list<Appointment>(appointments(), "supervisorId", who.id), list<Slot>(slots(), "supervisorId", who.id)]);
      const busy = [...appts.filter((a) => a.status === "scheduled"), ...mine.filter((s) => s.status === "open")];
      const fresh = wanted.filter((w) => !busy.some((b) => overlaps(b, w)));
      const batch = adminDb.batch();
      for (const { date, time } of fresh) {
        batch.set(slots().doc(), { supervisorId: who.id, date, time, duration, status: "open", appointmentId: null, meetLink: clean(body.meetLink, 500), createdAt: now });
      }
      if (fresh.length) await batch.commit();
      return NextResponse.json({ success: true, created: fresh.length, skipped: wanted.length - fresh.length, days: days.length });
    }
    if (body.action === "delete_slot") {
      const ref = slots().doc(clean(body.id, 100));
      const snap = await ref.get();
      const s = snap.data() as Slot | undefined;
      if (!s || s.supervisorId !== who.id) return fail("NOT_FOUND", 404);
      if (s.status !== "open") return fail("الموعد محجوز؛ ألغِ الجلسة بدلًا من ذلك.", 409);
      await ref.delete();
      return NextResponse.json({ success: true });
    }

    if (body.action === "schedule") {
      const { date, time } = body;
      const duration = Number(body.duration);
      if (!validDate(date) || !validTime(time) || !validDuration(duration)) return fail("أكمل التاريخ والوقت والمدة.");
      if (!startsAfterNow(date, time) || !withinBookingWindow(date)) return fail("اختر وقتًا قادمًا.");
      if (!validMeetLink(body.meetLink)) return fail("رابط الاجتماع غير صحيح (يبدأ بـ https).");
      if (awayOn(leaveOf(await supervisorDoc(who.id)), date)) return fail("هذا اليوم ضمن إجازتك المعتمدة.", 409);
      const tSnap = await adminDb.collection("trainees").doc(clean(body.traineeId, 100)).get();
      const t = tSnap.data();
      if (!t || t.currentSupervisorId !== who.id || t.status !== "active") return fail("اختر متدربًا من متدربيك النشطين.");
      const conflict = await clash(who.id, tSnap.id, { date, time, duration });
      if (conflict) return fail(conflict, 409);
      const ref = appointments().doc();
      const appt: Omit<Appointment, "id"> = {
        supervisorId: who.id, supervisorName: who.name, traineeId: tSnap.id, traineeName: String(t.name || ""),
        date, time, duration, status: "scheduled", createdBy: "supervisor", slotId: null,
        meetLink: clean(body.meetLink, 500), notes: clean(body.notes, 500), createdAt: now, updatedAt: now,
      };
      await ref.set(appt);
      await traineeNotice(tSnap.id, "جلسة إشراف جديدة", `جدول ${who.name} معك جلسة إشراف ${when(appt)}.`);
      await notify(String(t.email || ""), "جلسة إشراف جديدة", `أهلًا ${appt.traineeName}`,
        [`جدول ${who.name} معك جلسة إشراف ${when(appt)}.`, ...(appt.meetLink ? [`رابط الجلسة: ${appt.meetLink}`] : [])], TRAINEE_PATH, "عرض جلساتي");
      return NextResponse.json({ success: true, id: ref.id });
    }

    if (body.action === "set_link") {
      if (!validMeetLink(body.meetLink)) return fail("رابط الاجتماع غير صحيح (يبدأ بـ https).");
      const ref = appointments().doc(clean(body.id, 100));
      const a = (await ref.get()).data() as Appointment | undefined;
      if (!a || a.supervisorId !== who.id) return fail("NOT_FOUND", 404);
      await ref.update({ meetLink: clean(body.meetLink, 500), updatedAt: now });
      return NextResponse.json({ success: true });
    }

    if (body.action === "set_status") {
      if (!["completed", "missed", "scheduled"].includes(body.status)) return fail("حالة غير صحيحة.");
      const ref = appointments().doc(clean(body.id, 100));
      const a = (await ref.get()).data() as Appointment | undefined;
      if (!a || a.supervisorId !== who.id) return fail("NOT_FOUND", 404);
      if (a.status === "cancelled") return fail("الجلسة ملغاة.", 409);
      if (body.status !== "scheduled" && startsAfterNow(a.date, a.time)) return fail("لم يحن موعد الجلسة بعد.", 409);
      await ref.update({ status: body.status, updatedAt: now });
      return NextResponse.json({ success: true });
    }
  }

  // ---- Trainee -------------------------------------------------------------------------------
  if (who.role === "trainee" && body.action === "book") {
    if (!who.active || !who.supervisorId) return fail("الحجز متاح للمتدربين النشطين مع مشرف.", 403);
    const slotRef = slots().doc(clean(body.slotId, 100));
    const pre = (await slotRef.get()).data() as Slot | undefined;
    if (!pre || pre.supervisorId !== who.supervisorId) return fail("الموعد غير متاح.", 404);
    const mine = await list<Appointment>(appointments(), "traineeId", who.id);
    if (mine.some((a) => a.status === "scheduled" && overlaps(a, pre))) return fail("عندك جلسة أخرى في نفس الوقت.", 409);
    const apptRef = appointments().doc();
    const result = await adminDb.runTransaction(async (tx) => {
      const [slotSnap, supSnap] = await Promise.all([tx.get(slotRef), tx.get(adminDb.collection("supervisors").doc(who.supervisorId))]);
      const s = slotSnap.data() as Slot | undefined;
      const sup = supSnap.data();
      if (!s || s.status !== "open" || s.supervisorId !== who.supervisorId) return "TAKEN";
      if (!sup || sup.isActive === false || sup.supervisionBookingOpen !== true) return "CLOSED";
      if (awayOn(leaveOf(sup), s.date)) return "AWAY";
      if (!startsAfterNow(s.date, s.time)) return "PAST";
      const appt: Omit<Appointment, "id"> = {
        supervisorId: who.supervisorId, supervisorName: String(sup.name || ""), traineeId: who.id, traineeName: who.name,
        date: s.date, time: s.time, duration: s.duration, status: "scheduled", createdBy: "trainee", slotId: slotSnap.id,
        meetLink: s.meetLink || "", notes: clean(body.notes, 500), createdAt: now, updatedAt: now,
      };
      tx.set(apptRef, appt);
      tx.update(slotRef, { status: "booked", appointmentId: apptRef.id });
      return { ...appt, supervisorEmail: String(sup.email || "") };
    });
    if (result === "TAKEN") return fail("سبقك أحد لهذا الموعد. اختر موعدًا آخر.", 409);
    if (result === "CLOSED") return fail("الحجز مغلق حاليًا لدى مشرفك.", 409);
    if (result === "AWAY") return fail("مشرفك في إجازة في هذا اليوم. اختر موعدًا آخر.", 409);
    if (result === "PAST") return fail("فات وقت هذا الموعد.", 409);
    await notify(result.supervisorEmail, `حجز جلسة إشراف | ${who.name}`, `أهلًا ${result.supervisorName}`,
      [`حجز ${who.name} جلسة إشراف معك ${when(result)}.`, ...(result.notes ? [`ملاحظة المتدرب: ${result.notes}`] : [])], SUPERVISOR_PATH, "عرض الجلسات");
    return NextResponse.json({ success: true, id: apptRef.id });
  }

  // ---- Either side: cancel ------------------------------------------------------------------
  if (body.action === "cancel") {
    const ref = appointments().doc(clean(body.id, 100));
    const result = await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const a = snap.data() as Appointment | undefined;
      const mine = a && (who.role === "supervisor" ? a.supervisorId === who.id : a.traineeId === who.id);
      if (!a || !mine) return "NOT_FOUND";
      if (a.status !== "scheduled") return "LOCKED";
      if (!startsAfterNow(a.date, a.time)) return "STARTED";
      tx.update(ref, { status: "cancelled", cancelledBy: who.role, cancelReason: clean(body.reason, 300), cancelledAt: now, updatedAt: now });
      // A slot the trainee booked goes back on offer.
      if (a.slotId) tx.update(slots().doc(a.slotId), { status: "open", appointmentId: null });
      return a;
    });
    if (result === "NOT_FOUND") return fail("NOT_FOUND", 404);
    if (result === "LOCKED") return fail("الجلسة ليست مجدولة.", 409);
    if (result === "STARTED") return fail("بدأ موعد الجلسة؛ لا يمكن إلغاؤها.", 409);
    const notice = hoursUntil(result.date, result.time);
    const reason = clean(body.reason, 300);
    if (who.role === "trainee") {
      const sup = await supervisorDoc(result.supervisorId);
      await notify(String(sup?.email || ""), `إلغاء جلسة إشراف | ${who.name}`, `أهلًا ${result.supervisorName}`,
        [`ألغى ${who.name} جلسة الإشراف ${when(result)}، قبل موعدها بـ ${Math.floor(notice)} ساعة.`, ...(reason ? [`السبب: ${reason}`] : [])], SUPERVISOR_PATH, "عرض الجلسات");
    } else {
      const t = (await adminDb.collection("trainees").doc(result.traineeId).get()).data();
      await traineeNotice(result.traineeId, "إلغاء جلسة إشراف", `ألغى ${who.name} جلسة الإشراف ${when(result)}.${reason ? ` السبب: ${reason}` : ""}`);
      await notify(String(t?.email || ""), "إلغاء جلسة إشراف", `أهلًا ${result.traineeName}`,
        [`ألغى ${who.name} جلسة الإشراف ${when(result)}.`, ...(reason ? [`السبب: ${reason}`] : [])], TRAINEE_PATH, "عرض جلساتي");
    }
    return NextResponse.json({ success: true, noticeHours: Math.max(0, Math.round(notice * 10) / 10) });
  }

  return fail("UNKNOWN_ACTION");
}
