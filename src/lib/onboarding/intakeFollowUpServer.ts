import "server-only";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase/admin";
import { agreementHeld, type Offer } from "@/lib/agreements/model";
import { ACCOUNTANTS } from "@/lib/auth/accountantPolicy";
import { assistantCanAccessSupervisor, assistantCanAccessTrainee, validAssistantScope, type AssistantAccess } from "@/lib/auth/assistantPolicy";
import { AssistantError, assistantAudit, liveAssistant, scopedTrainee } from "@/lib/auth/assistantOperations";
import { inviteTraineeWith } from "@/lib/auth/supervisorInvite";
import { sendAgreementEmail } from "@/lib/email/emailService";
import { offersSupervision } from "@/lib/admin/accountType";
import {
  INTAKE_RECORDABLE, INTAKE_REMINDABLE, OWNER_LABEL, QUOTE_REQUESTS, intakeCancellable, intakeFollowUp, intakeOpen, traineeReminderDue,
  type FollowUpFacts, type Intake, type IntakeFollowUp, type IntakeStatus,
} from "./intake";
import { createQuoteRequest, notifyQuoteRequest, portalUrl, stagesFor, supervisorName } from "./intakeServer";

type Doc = FirebaseFirestore.DocumentSnapshot;
const appUrl = () => process.env.NEXT_PUBLIC_APP_URL || "https://spv.sulukera.com";
const riyadhToday = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(now);
const MANUAL_COOLDOWN_MS = 24 * 3_600_000;
/** Offer log events that are not a step of their own. */
const NOT_A_STEP = new Set(["auto_reminder", "resent", "agreement_uploaded", "agreement_file_removed", "payment_link_sent"]);

/** When an offer entered its current step: the last log entry that moved it, or its last update. */
function offerStepAt(o: Partial<Offer>) {
  const steps = (o.log || []).filter((x) => !NOT_A_STEP.has(x.e)).map((x) => x.at).sort();
  return steps.pop() || o.updatedAt || o.createdAt || "";
}

/** Reads the booking, offer and quote request each open request depends on, in a few batched reads. */
export async function followUpFacts(docs: Doc[]) {
  const intakes = docs.map((d) => [d, d.data()?.intake as Intake] as const);
  const ids = (pick: (i: Intake) => string | undefined, when: (i: Intake) => boolean) =>
    [...new Set(intakes.filter(([, i]) => intakeOpen(i) && when(i)).map(([, i]) => String(pick(i) || "")).filter(Boolean))];
  const bookingIds = ids((i) => i.bookingId, (i) => i.status === "interview_booked");
  const offerIds = ids((i) => i.offerId, (i) => i.status === "quote_sent");
  const requestIds = ids((i) => i.quoteRequestId, (i) => i.status === "awaiting_quote");
  const get = (collection: string, list: string[]) => (list.length ? adminDb.getAll(...list.map((id) => adminDb.collection(collection).doc(id))) : Promise.resolve([] as Doc[]));
  const [bookings, offers, requests] = await Promise.all([get("bookings", bookingIds), get("supervisionOffers", offerIds), get(QUOTE_REQUESTS, requestIds)]);
  const byId = (list: Doc[]) => new Map(list.filter((d) => d.exists).map((d) => [d.id, d.data()!]));
  const bookingMap = byId(bookings), offerMap = byId(offers), requestMap = byId(requests);
  const facts = new Map<string, FollowUpFacts>();
  for (const [doc, intake] of intakes) {
    if (!intake?.status) continue;
    const offer = intake.offerId ? (offerMap.get(intake.offerId) as Partial<Offer> | undefined) : undefined;
    const request = intake.quoteRequestId ? requestMap.get(intake.quoteRequestId) : undefined;
    const booking = intake.bookingId ? bookingMap.get(intake.bookingId) : undefined;
    facts.set(doc.id, {
      status: intake.status, updatedAt: intake.updatedAt || intake.createdAt, interviewDoneAt: intake.interviewDoneAt,
      bookingDate: booking && booking.status !== "cancelled" ? String(booking.date || "") || undefined : undefined,
      offerStatus: offer?.status, offerStepAt: offer ? offerStepAt(offer) : undefined,
      agreementHeld: offer ? agreementHeld(offer as Offer) : undefined,
      quoteRequestClosed: request ? request.status === "cancelled" : undefined,
    });
  }
  return facts;
}

/** The trainee's nudge for the step they are on. A trainee who never signed in gets a fresh activation link. */
async function mailTrainee(trainee: Doc, status: IntakeStatus, automatic: boolean) {
  const data = trainee.data() || {};
  const intake = data.intake as Intake;
  const email = String(data.email || "").trim().toLowerCase();
  if (!email.includes("@")) throw new AssistantError("MISSING_EMAIL", 400);
  const name = String(data.name || "");
  const decide = status === "awaiting_decision";
  const interviewer = decide && intake.interviewSupervisorId ? await supervisorName(intake.interviewSupervisorId) : "";
  const subject = decide ? "هل ترغب في الاستمرار مع المشرف؟ | سلوكيرا" : status === "declined" ? "احجز مقابلتك مع مشرف آخر | سلوكيرا" : "تذكير بحجز مقابلتك الأولية | سلوكيرا";
  const lines = decide
    ? [`نذكّرك بتسجيل قرارك بعد مقابلتك الأولية${interviewer ? ` مع ${interviewer}` : ""}: هل ترغب في الاستمرار مع المشرف؟`, "إن رغبت بالاستمرار يصلك عرض السعر قريبًا، وإن لم ترغب يمكنك حجز مقابلة مع مشرف آخر دون رسوم إضافية."]
    : status === "declined"
      ? ["يمكنك حجز مقابلتك الأولية الثانية مع مشرف آخر من صفحتك، فالرسوم تشمل مقابلتين.", "اختر المشرف والموعد المناسبين لك من المواعيد المتاحة."]
      : ["طلب مقابلتك الأولية جاهز، ولم تحجز موعدك بعد.", "اختر المشرف والموعد المناسبين لك من صفحتك. تشمل الرسوم مقابلتين أوليتين."];
  const activated = data.accountStatus === "active";
  if (!activated) lines.push("فعّل حسابك أولًا وعيّن كلمة المرور من الزر أدناه.");
  if (automatic) lines.push("إن كنت أنهيت هذه الخطوة فتجاهل هذه الرسالة.");
  const send = (url: string) => sendAgreementEmail({
    to: email, subject, title: `أهلًا ${name}`, paragraphs: lines,
    button: { label: !activated ? "تفعيل الحساب" : decide ? "تسجيل القرار" : "حجز المقابلة", url },
  });
  if (activated) await send(portalUrl());
  else await inviteTraineeWith({ id: trainee.id, name, email }, send);
}

/** The assistant resends the booking or decision email; once a day per request. */
export async function remindIntakeTrainee(user: AssistantAccess, traineeId: string) {
  const now = new Date().toISOString();
  const trainee = await adminDb.runTransaction(async (tx) => {
    const record = await scopedTrainee(tx, user, traineeId);
    const intake = record.data()?.intake as Intake | undefined;
    if (!intakeOpen(intake) || !INTAKE_REMINDABLE.includes(intake.status)) throw new AssistantError("WRONG_STATUS", 409);
    const last = Date.parse(String((intake as Intake & { manualReminderAt?: string }).manualReminderAt || ""));
    if (Number.isFinite(last) && Date.now() - last < MANUAL_COOLDOWN_MS) throw new AssistantError("REMINDED_TODAY", 429);
    tx.update(record.ref, { "intake.manualReminderAt": now });
    assistantAudit(tx, user, "assistant_intake_reminded", record.id, { status: intake.status });
    return record;
  });
  try { await mailTrainee(trainee, (trainee.data()!.intake as Intake).status, false); }
  catch (error) {
    await trainee.ref.update({ "intake.manualReminderAt": FieldValue.delete() }).catch(() => undefined);
    throw error instanceof AssistantError ? error : new AssistantError("EMAIL_FAILED", 502);
  }
  return { message: `أُرسل التذكير إلى ${trainee.data()!.email}.` };
}

/** The assistant closes a request that will not go on (refund, duplicate, the trainee withdrew). */
export async function cancelIntake(user: AssistantAccess, traineeId: string, reason: string) {
  const now = new Date().toISOString();
  await adminDb.runTransaction(async (tx) => {
    const record = await scopedTrainee(tx, user, traineeId);
    const intake = record.data()?.intake as Intake | undefined;
    if (!intakeOpen(intake)) throw new AssistantError("WRONG_STATUS", 409);
    const [request, offer] = await Promise.all([
      intake.quoteRequestId ? tx.get(adminDb.collection(QUOTE_REQUESTS).doc(intake.quoteRequestId)) : null,
      intake.offerId ? tx.get(adminDb.collection("supervisionOffers").doc(intake.offerId)) : null,
    ]);
    const facts = { status: intake.status, quoteRequestClosed: request?.data()?.status === "cancelled", offerStatus: offer?.data()?.status };
    if (!intakeCancellable(facts)) throw new AssistantError("NOT_CANCELLABLE", 409);
    tx.update(record.ref, { "intake.status": "cancelled", "intake.cancelledAt": now, "intake.cancelledBy": user.id, "intake.cancelReason": reason, "intake.updatedAt": now, updatedAt: now });
    assistantAudit(tx, user, "assistant_intake_cancelled", record.id, { from: intake.status, reason });
  });
  return { message: "أُلغي الطلب، ولن يصل المتدرب أي تذكير بعده." };
}

/**
 * The assistant records an interview held outside the system's booking, or one whose supervisor
 * did not mark it done. Continue opens the accountant's quote request; otherwise the trainee decides.
 */
export async function recordIntakeInterview(user: AssistantAccess, traineeId: string, supervisorId: string, wantsToContinue: boolean) {
  const now = new Date().toISOString();
  const result = await adminDb.runTransaction(async (tx) => {
    const live = await liveAssistant(tx, user);
    const record = await tx.get(adminDb.collection("trainees").doc(traineeId));
    if (!record.exists || !assistantCanAccessTrainee(live, record.data()!)) throw new AssistantError("FORBIDDEN");
    const data = record.data()!;
    const intake = data.intake as Intake | undefined;
    if (!intakeOpen(intake) || !INTAKE_RECORDABLE.includes(intake.status)) throw new AssistantError("WRONG_STATUS", 409);
    const [provider, booking] = await Promise.all([
      tx.get(adminDb.collection("supervisors").doc(supervisorId)),
      intake.status === "interview_booked" && intake.bookingId ? tx.get(adminDb.collection("bookings").doc(intake.bookingId)) : null,
    ]);
    if (booking?.exists) {
      // A booked interview is recorded only once its day has come, and only with the booked supervisor.
      if (String(booking.data()?.date || "9999") > riyadhToday()) throw new AssistantError("INTERVIEW_NOT_YET", 409);
      if (booking.data()?.supervisorId !== supervisorId) throw new AssistantError("INVALID_SCOPE", 400);
    } else if (intake.supervisorScope !== "all" && !intake.supervisorIds.includes(supervisorId)) throw new AssistantError("INVALID_SCOPE", 400);
    if (!assistantCanAccessSupervisor(live, supervisorId)) throw new AssistantError("FORBIDDEN");
    if (!provider.exists || provider.data()?.isActive === false || !offersSupervision(provider.data() || {})) throw new AssistantError("INVALID_SCOPE", 400);
    const status: IntakeStatus = wantsToContinue ? "awaiting_quote" : "awaiting_decision";
    const name = String(provider.data()?.name || "");
    const update: Record<string, unknown> = {
      "intake.status": status, "intake.interviewSupervisorId": supervisorId, "intake.interviewDoneAt": now, "intake.interviewRecordedBy": user.id, "intake.updatedAt": now,
      // The decision then goes through the trainee's page, which reads requests without a booking.
      ...(intake.bookingId ? { "intake.bookingId": FieldValue.delete(), "intake.recordedBookingId": intake.bookingId } : {}),
      interviewSupervisorId: supervisorId, ...stagesFor(status), updatedAt: now,
      ...(wantsToContinue ? { traineeContinuationIntent: "continue" } : { traineeContinuationIntent: FieldValue.delete() }),
    };
    let seed = null;
    if (wantsToContinue) {
      seed = { traineeId: record.id, name: String(data.name || ""), email: String(data.email || ""), phone: String(data.phone || ""), license: String(data.license || ""),
        service: String(data.serviceType || "fieldwork"), supervisorId, supervisorName: name, orderRef: intake.orderRef, createdBy: user.id, createdByName: user.name };
      update["intake.quoteRequestId"] = createQuoteRequest(tx, seed, now);
    }
    tx.update(record.ref, update);
    if (data.lifecycleStage !== stagesFor(status).lifecycleStage)
      tx.create(adminDb.collection("traineeLifecycleTransitions").doc(), {
        traineeId: record.id, fromStage: data.lifecycleStage || null, toStage: stagesFor(status).lifecycleStage, reason: "تسجيل المقابلة الأولية بواسطة مساعد إداري",
        changedAt: now, changedMonth: now.slice(0, 7), changedBy: user.id,
      });
    assistantAudit(tx, user, "assistant_intake_interview_recorded", record.id, { supervisorId, wantsToContinue, from: intake.status });
    return { seed, status };
  });
  if (result.seed) {
    await notifyQuoteRequest(result.seed);
    return { message: "سُجّلت المقابلة ورغبة الاستمرار، ووصل المحاسب طلب عرض السعر." };
  }
  const trainee = await adminDb.collection("trainees").doc(traineeId).get();
  try { await mailTrainee(trainee, "awaiting_decision", false); return { message: "سُجّلت المقابلة، ووصل المتدرب بريد تسجيل قراره." }; }
  catch (error) { console.error("[intake] decision email:", error); return { message: "سُجّلت المقابلة، لكن تعذّر إرسال البريد للمتدرب؛ أرسل التذكير من البطاقة." }; }
}

type LateRow = { id: string; name: string; data: FirebaseFirestore.DocumentData; follow: IntakeFollowUp };
const isWorkingDay = (now: Date) => ![5, 6].includes(new Date(`${riyadhToday(now)}T12:00:00Z`).getUTCDay());

/**
 * Daily: automatic reminders to trainees who have not booked or decided, then, on working days,
 * one summary of late requests to each assistant in scope and one to the accountants.
 */
export async function runIntakeFollowUps(now = new Date()) {
  const snap = await adminDb.collection("trainees").where("intake.paid", "==", true).limit(500).get();
  const open = snap.docs.filter((d) => intakeOpen(d.data().intake));
  const facts = await followUpFacts(open);
  let reminded = 0;

  for (const doc of open) {
    const f = facts.get(doc.id);
    const intake = doc.data().intake as Intake & { autoReminder?: { status: string; count: number }; manualReminderAt?: string };
    if (!f) continue;
    const sent = intake.autoReminder?.status === intake.status ? intake.autoReminder.count : 0;
    const due = traineeReminderDue(f, sent, now);
    if (!due) continue;
    const manual = Date.parse(String(intake.manualReminderAt || ""));
    if (Number.isFinite(manual) && now.getTime() - manual < MANUAL_COOLDOWN_MS) continue;
    // Claim first, so a second run cannot send the same reminder twice.
    const claimed = await adminDb.runTransaction(async (tx) => {
      const current = (await tx.get(doc.ref)).data()?.intake as typeof intake | undefined;
      if (!current || current.status !== intake.status || (current.autoReminder?.status === current.status ? current.autoReminder.count : 0) !== sent) return false;
      tx.update(doc.ref, { "intake.autoReminder": { status: intake.status, count: due.count, at: now.toISOString() } });
      return true;
    });
    if (!claimed) continue;
    try { await mailTrainee(doc, intake.status, true); reminded += 1; }
    catch (error) { console.error("[intake] auto reminder:", doc.id, error); }
  }

  if (!isWorkingDay(now)) return { reminded, summaries: 0 };
  const late: LateRow[] = open.flatMap((d) => {
    const follow = facts.get(d.id) && intakeFollowUp(facts.get(d.id)!, now);
    return follow?.late ? [{ id: d.id, name: String(d.data().name || ""), data: d.data(), follow }] : [];
  });
  if (!late.length) return { reminded, summaries: 0 };
  // One summary per recipient per day, even if the job runs again.
  const today = riyadhToday(now);
  const firstToday = async (key: string) => {
    try { await adminDb.collection("intakeSummaries").doc(`${key}_${today}`).create({ day: today, at: now.toISOString(), count: late.length }); return true; }
    catch (error) { if ((error as { code?: number }).code === 6) return false; throw error; }
  };
  const line = (r: LateRow) => `${r.name}: ${r.follow.reason}. بانتظار ${OWNER_LABEL[r.follow.owner]}.`;
  let summaries = 0;

  const assistants = await adminDb.collection("administrativeAssistants").where("active", "==", true).limit(50).get();
  for (const a of assistants.docs) {
    const data = a.data();
    if (data.role !== "administrative_assistant" || !validAssistantScope(data) || !String(data.email || "").includes("@")) continue;
    const access: AssistantAccess = { id: a.id, name: String(data.name || ""), email: String(data.email), active: true, scope: data.scope, supervisorIds: data.supervisorIds };
    const mine = late.filter((r) => assistantCanAccessTrainee(access, r.data));
    if (!mine.length || !(await firstToday(a.id))) continue;
    try {
      await sendAgreementEmail({
        to: access.email, subject: `طلبات مقابلات متأخرة: ${mine.length} | سلوكيرا`, title: `أهلًا ${access.name}`,
        paragraphs: [`هذه طلبات المقابلات الأولية المتأخرة اليوم، وعددها ${mine.length}:`, ...mine.slice(0, 40).map(line),
          ...(mine.length > 40 ? [`و${mine.length - 40} طلبات أخرى في صفحة المتابعة.`] : []),
          "التذكيرات التلقائية للمتدربين تُرسل من النظام؛ تابع البقية من صفحة المتابعة."],
        button: { label: "فتح صفحة المتابعة", url: `${appUrl()}/ar/assistant` },
      });
      summaries += 1;
    } catch (error) { console.error("[intake] assistant summary:", a.id, error); }
  }

  const finance = late.filter((r) => r.follow.owner === "accountant");
  if (finance.length) {
    const accountants = await adminDb.collection(ACCOUNTANTS).where("active", "==", true).limit(20).get();
    const to = [...new Set(accountants.docs.map((d) => String(d.data().email || "").trim().toLowerCase()).filter((e) => e.includes("@")))];
    if (to.length && (await firstToday("finance"))) try {
      await sendAgreementEmail({
        to, subject: `طلبات بانتظار المحاسب: ${finance.length} | سلوكيرا`, title: "طلبات متأخرة بانتظارك",
        paragraphs: ["هذه الطلبات تجاوزت يومي عمل بانتظار خطوة من المحاسب:", ...finance.slice(0, 40).map((r) => `${r.name}: ${r.follow.reason}.`)],
        button: { label: "فتح عروض الأسعار", url: `${appUrl()}/ar/finance` },
      });
      summaries += 1;
    } catch (error) { console.error("[intake] finance summary:", error); }
  }
  return { reminded, summaries };
}

