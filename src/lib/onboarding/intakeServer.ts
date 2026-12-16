import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { ADMIN_EMAIL } from "@/lib/agreements/model";
import { initialTargets, POST_LICENSE_LABEL } from "@/lib/postLicense";
import { ACCOUNTANTS } from "@/lib/auth/accountantPolicy";
import { assistantCanAccessSupervisor, type AssistantAccess } from "@/lib/auth/assistantPolicy";
import { AssistantError, assistantAudit, liveAssistant } from "@/lib/auth/assistantOperations";
import { inviteTraineeWith } from "@/lib/auth/supervisorInvite";
import { sendAgreementEmail } from "@/lib/email/emailService";
import { getSessionUser } from "@/lib/auth/serverAuth";
import { offersSupervision } from "@/lib/admin/accountType";
import { normalizeIdentityPhone } from "@/lib/identity/normalize";
import { initialIntakeStatus, intakeAllowsBooking, intakeOpen, QUOTE_REQUESTS, type Intake, type IntakeInput, type IntakeStatus } from "./intake";

const appUrl = () => process.env.NEXT_PUBLIC_APP_URL || "https://spv.sulukera.com";
export const portalUrl = () => `${appUrl()}/ar/trainee-dashboard`;
const keyFor = (kind: "email" | "phone", value: string) => adminDb.collection("identityKeys").doc(`${kind}_${createHash("sha256").update(value).digest("hex")}`);
const OPEN_OFFER = ["quote_sent", "trainee_signing", "supervisor_signing", "payment_pending", "admin_review"];

/** Lifecycle and board stage that match each request status. */
export function stagesFor(status: IntakeStatus) {
  if (status === "awaiting_booking" || status === "interview_booked") return { lifecycleStage: "initial_interview", onboardingStage: "initial_interview" };
  if (status === "awaiting_decision") return { lifecycleStage: "post_interview", onboardingStage: "awaiting_decisions" };
  if (status === "declined") return { lifecycleStage: "initial_interview", onboardingStage: "initial_interview" };
  return { lifecycleStage: "post_interview", onboardingStage: "admin_review" };
}

export type QuoteSeed = { traineeId: string; name: string; email: string; phone: string; license: string; service?: string; supervisorId: string; supervisorName: string; orderRef: string; createdBy: string; createdByName: string };

export function createQuoteRequest(tx: FirebaseFirestore.Transaction, seed: QuoteSeed, now: string) {
  const ref = adminDb.collection(QUOTE_REQUESTS).doc();
  tx.create(ref, { ...seed, status: "pending", source: "intake", createdAt: now, updatedAt: now });
  tx.create(adminDb.collection("notifications").doc(), {
    targetType: "admin", type: "quote_request", traineeId: seed.traineeId, read: false, createdAt: now,
    message: `طلب عرض سعر جديد: ${seed.name} مع ${seed.supervisorName}`,
  });
  return ref.id;
}

/** Accountants and the admin learn about a new quote request by email; failures never block the request. */
export async function notifyQuoteRequest(seed: Pick<QuoteSeed, "name" | "supervisorName" | "license" | "service" | "orderRef">) {
  const accountants = await adminDb.collection(ACCOUNTANTS).where("active", "==", true).limit(20).get();
  const to = [...new Set([ADMIN_EMAIL, ...accountants.docs.map((d) => String(d.data().email || "").trim().toLowerCase()).filter(Boolean)])];
  try {
    await sendAgreementEmail({
      to, subject: `طلب عرض سعر جديد | ${seed.name}`, title: "طلب عرض سعر جديد",
      paragraphs: [
        `أبدى ${seed.name} رغبته في الاستمرار مع ${seed.supervisorName} بعد المقابلة الأولية.`,
        `المسار: ${seed.service === "post_license" ? `${POST_LICENSE_LABEL} · ` : ""}${seed.license}${seed.orderRef ? ` — رقم طلب عصارة: ${seed.orderRef}` : ""}.`,
        "الطلب ظاهر أعلى صفحة عروض الأسعار، وزر «إعداد العرض» يعبّئ بيانات المتدرب والمشرف.",
      ],
      button: { label: "فتح طلبات عروض الأسعار", url: `${appUrl()}/ar/finance` },
    });
  } catch (error) { console.error("[intake] quote request email:", error); }
}

export async function supervisorName(id: string) {
  return String((await adminDb.collection("supervisors").doc(id).get()).data()?.name || "المشرف");
}

/** The assistant opens a paid interview request: a new onboarding trainee, or an existing one still in onboarding. */
export async function openIntake(user: AssistantAccess, input: IntakeInput) {
  const email = input.email, phone = normalizeIdentityPhone(input.phone);
  if (!phone || email === process.env.ADMIN_EMAIL?.trim().toLowerCase() || email === user.email) throw new AssistantError("INVALID_DATA", 400);
  try {
    const identity = await adminAuth.getUserByEmail(email);
    const role = identity.customClaims?.role;
    if (role && role !== "trainee") throw new AssistantError("EMAIL_EXISTS", 409);
  } catch (error: any) { if (error instanceof AssistantError) throw error; if (error.code !== "auth/user-not-found") throw error; }

  const status = initialIntakeStatus(input);
  const now = new Date().toISOString();
  const result = await adminDb.runTransaction(async (tx) => {
    const live = await liveAssistant(tx, user);
    // «جميع المشرفين المتاحين» stays inside the assistant's own scope.
    const scope = input.supervisorScope === "all" && live.scope !== "all" ? "list" : input.supervisorScope;
    const allowedIds = scope === "all" ? [] : input.supervisorScope === "all" ? live.supervisorIds : input.supervisorIds;
    const checkIds = [...new Set([...allowedIds, ...(input.interviewSupervisorId ? [input.interviewSupervisorId] : [])])];
    if (checkIds.some((id) => !assistantCanAccessSupervisor(live, id))) throw new AssistantError("FORBIDDEN");
    const [existing, offers, providerEmail, ...providers] = await Promise.all([
      tx.get(adminDb.collection("trainees").where("email", "==", email).limit(1)),
      tx.get(adminDb.collection("supervisionOffers").where("trainee.email", "==", email).limit(20)),
      tx.get(adminDb.collection("supervisors").where("email", "==", email).limit(1)),
      ...checkIds.map((id) => tx.get(adminDb.collection("supervisors").doc(id))),
    ]);
    if (!providerEmail.empty) throw new AssistantError("EMAIL_EXISTS", 409);
    if (providers.some((p) => !p.exists || p.data()?.isActive === false || !offersSupervision(p.data() || {}))) throw new AssistantError("INVALID_SCOPE", 400);
    if (offers.docs.some((d) => OPEN_OFFER.includes(String(d.data().status)))) throw new AssistantError("OFFER_EXISTS", 409);
    const current = existing.docs[0];
    const data = current?.data();
    if (current && (data?.status === "active" || data?.currentSupervisorId || data?.lifecycleStage === "active_service")) throw new AssistantError("ACTIVE_TRAINEE", 409);
    if (current && intakeOpen(data?.intake)) throw new AssistantError("INTAKE_EXISTS", 409);
    if (!current) {
      // Every read happens before the first write of the transaction.
      const [emailKey, phoneKey, phones] = await Promise.all([
        tx.get(keyFor("email", email)), tx.get(keyFor("phone", phone)), tx.get(adminDb.collection("trainees").where("phone", "==", phone).limit(1)),
      ]);
      if (emailKey.exists) throw new AssistantError("EMAIL_EXISTS", 409);
      if (phoneKey.exists || !phones.empty) throw new AssistantError("PHONE_EXISTS", 409);
    }

    const ref = current?.ref || adminDb.collection("trainees").doc();
    const interviewSupervisor = input.interviewSupervisorId ? providers[checkIds.indexOf(input.interviewSupervisorId)] : null;
    const intake: Intake = {
      paid: true, orderRef: input.orderRef, supervisorScope: scope, supervisorIds: allowedIds, status,
      createdBy: user.id, createdByName: user.name, createdAt: now, updatedAt: now,
      ...(input.interviewDone ? { interviewSupervisorId: input.interviewSupervisorId, interviewDoneAt: now } : {}),
    };
    let quoteRequestId = "";
    if (status === "awaiting_quote") {
      quoteRequestId = createQuoteRequest(tx, {
        traineeId: ref.id, name: input.name, email, phone, license: input.license, service: input.serviceType, supervisorId: input.interviewSupervisorId,
        supervisorName: String(interviewSupervisor?.data()?.name || ""), orderRef: input.orderRef, createdBy: user.id, createdByName: user.name,
      }, now);
      intake.quoteRequestId = quoteRequestId;
    }
    const stages = stagesFor(status);
    const decision = input.interviewDone ? { interviewSupervisorId: input.interviewSupervisorId, ...(input.wantsToContinue ? { traineeContinuationIntent: "continue" } : {}) } : {};
    if (current) {
      tx.update(ref, { intake, serviceType: input.serviceType, ...stages, ...decision, ...(data?.createdByAssistant ? {} : { createdByAssistant: user.id }), updatedAt: now });
    } else {
      tx.create(ref, {
        name: input.name, email, phone, license: input.license, serviceType: input.serviceType, status: "onboarding", ...stages, ...decision,
        serviceAccessEnabled: false, currentSupervisorId: null, createdByAssistant: user.id, intake,
        ...initialTargets(input.license, input.serviceType), totalHours: 0, totalIndividualHours: 0, totalGroupHours: 0, createdAt: now, updatedAt: now,
      });
      tx.create(keyFor("email", email), { kind: "email", value: email, traineeId: ref.id });
      tx.create(keyFor("phone", phone), { kind: "phone", value: phone, traineeId: ref.id });
    }
    if (!current || data?.lifecycleStage !== stages.lifecycleStage)
      tx.create(adminDb.collection("traineeLifecycleTransitions").doc(), {
        traineeId: ref.id, fromStage: data?.lifecycleStage || null, toStage: stages.lifecycleStage, reason: "طلب مقابلة أولية مدفوعة بواسطة مساعد إداري",
        changedAt: now, changedMonth: now.slice(0, 7), changedBy: user.id,
      });
    assistantAudit(tx, user, "assistant_trainee_created", ref.id, { intake: status, orderRef: input.orderRef, attached: !!current });
    return { traineeId: ref.id, attached: !!current, quoteRequestId, interviewSupervisorName: String(interviewSupervisor?.data()?.name || "") };
  });

  let emailed = false;
  if (status === "awaiting_quote") {
    await notifyQuoteRequest({ name: input.name, supervisorName: result.interviewSupervisorName, license: input.license, service: input.serviceType, orderRef: input.orderRef });
  } else {
    const lines = status === "awaiting_booking"
      ? ["تم تأكيد طلب المقابلة الأولية الخاص بك.", "فعّل حسابك وعيّن كلمة المرور، ثم احجز موعد المقابلة من صفحتك مع أحد المشرفين المتاحين لك.", "تشمل الرسوم مقابلتين أوليتين."]
      : [`نأمل أن تكون مقابلتك الأولية مع ${result.interviewSupervisorName} مفيدة.`, "فعّل حسابك وعيّن كلمة المرور، ثم أخبرنا من صفحتك: هل ترغب في الاستمرار مع المشرف؟"];
    try {
      await inviteTraineeWith({ id: result.traineeId, name: input.name, email }, (link) => sendAgreementEmail({
        to: email, subject: status === "awaiting_booking" ? "احجز مقابلتك الأولية | سلوكيرا" : "هل ترغب في الاستمرار مع المشرف؟ | سلوكيرا",
        title: `أهلًا ${input.name}`, paragraphs: lines, button: { label: "تفعيل الحساب", url: link },
      }));
      emailed = true;
    } catch (error) { console.error("[intake] invite:", error); }
  }
  return { ...result, status, emailed };
}

/** Server-side gate for booking an interview while public booking is paused. Never trusts the client. */
export async function intakeBookingAllowed(email: string, supervisorId: string) {
  const session = await getSessionUser();
  if (session?.email?.trim().toLowerCase() !== email) return false;
  const trainee = (await adminDb.collection("trainees").where("email", "==", email).limit(1).get()).docs[0];
  return !!trainee && intakeAllowsBooking(trainee.data().intake, supervisorId);
}

/** After a successful intake booking: the request waits for the interview, and a previous decline is cleared. */
export async function markIntakeBooked(email: string, bookingId: string, supervisorId: string) {
  const trainee = (await adminDb.collection("trainees").where("email", "==", email).limit(1).get()).docs[0];
  if (!trainee || !intakeOpen(trainee.data().intake)) return;
  const now = new Date().toISOString();
  await trainee.ref.update({
    "intake.status": "interview_booked", "intake.bookingId": bookingId, "intake.interviewSupervisorId": supervisorId, "intake.updatedAt": now,
    traineeContinuationIntent: FieldValue.delete(), supervisorContinuationIntent: FieldValue.delete(), ...stagesFor("interview_booked"), updatedAt: now,
  });
}

/** The supervisor marked the interview completed: ask the trainee whether to continue. */
export async function onIntakeInterviewCompleted(booking: { studentEmail?: string; supervisorId?: string; bookingType?: string }) {
  if (booking.bookingType === "consultation") return;
  const email = String(booking.studentEmail || "").trim().toLowerCase();
  const trainee = (await adminDb.collection("trainees").where("email", "==", email).limit(1).get()).docs[0];
  const intake = trainee?.data().intake;
  if (!trainee || !intakeOpen(intake) || intake.status !== "interview_booked") return;
  const now = new Date().toISOString();
  await trainee.ref.update({ "intake.status": "awaiting_decision", "intake.interviewDoneAt": now, "intake.updatedAt": now, ...stagesFor("awaiting_decision"), updatedAt: now });
  const name = await supervisorName(String(booking.supervisorId || ""));
  try {
    await sendAgreementEmail({
      to: email, subject: "هل ترغب في الاستمرار مع المشرف؟ | سلوكيرا", title: `أهلًا ${trainee.data().name || ""}`,
      paragraphs: [`شكرًا لحضورك المقابلة الأولية مع ${name}.`, "هل ترغب في الاستمرار مع المشرف؟ سجّل قرارك من صفحتك، وإن رغبت بالاستمرار يصلك عرض السعر قريبًا.", "وإن لم ترغب، يمكنك حجز مقابلة مع مشرف آخر دون رسوم إضافية."],
      button: { label: "تسجيل القرار", url: portalUrl() },
    });
  } catch (error) { console.error("[intake] decision email:", error); }
}

/**
 * The trainee's decision on an intake. Continue alone opens the accountant's quote request;
 * decline lets the trainee book another allowed supervisor. Runs inside the caller's transaction.
 */
export function applyIntakeDecision(tx: FirebaseFirestore.Transaction, trainee: FirebaseFirestore.DocumentSnapshot, decision: "continue" | "decline", supervisorId: string, supervisorDisplay: string, now: string) {
  const data = trainee.data() || {};
  const intake = data.intake as Intake | undefined;
  if (!intakeOpen(intake) || intake.status !== "awaiting_decision") return null;
  if (decision === "decline") {
    tx.update(trainee.ref, { "intake.status": "declined", "intake.updatedAt": now });
    return { status: "declined" as const };
  }
  const seed: QuoteSeed = {
    traineeId: trainee.id, name: String(data.name || ""), email: String(data.email || ""), phone: String(data.phone || ""), license: String(data.license || ""),
    service: String(data.serviceType || "fieldwork"), supervisorId, supervisorName: supervisorDisplay, orderRef: intake.orderRef, createdBy: intake.createdBy, createdByName: intake.createdByName,
  };
  const quoteRequestId = createQuoteRequest(tx, seed, now);
  tx.update(trainee.ref, { "intake.status": "awaiting_quote", "intake.quoteRequestId": quoteRequestId, "intake.updatedAt": now, ...stagesFor("awaiting_quote"), updatedAt: now });
  return { status: "awaiting_quote" as const, seed };
}

/** Decision without a booking in the system (interview recorded by the assistant). */
export async function decideIntakeWithoutBooking(email: string, decision: "continue" | "decline") {
  const now = new Date().toISOString();
  const traineeRef = (await adminDb.collection("trainees").where("email", "==", email).limit(1).get()).docs[0]?.ref;
  if (!traineeRef) return null;
  const pre = (await traineeRef.get()).data()?.intake as Intake | undefined;
  const display = pre?.interviewSupervisorId ? await supervisorName(pre.interviewSupervisorId) : "";
  const result = await adminDb.runTransaction(async (tx) => {
    const trainee = await tx.get(traineeRef);
    const intake = trainee.data()?.intake as Intake | undefined;
    if (!intakeOpen(intake) || intake.status !== "awaiting_decision" || intake.bookingId || !intake.interviewSupervisorId) return null;
    const outcome = applyIntakeDecision(tx, trainee, decision, intake.interviewSupervisorId, display, now);
    tx.update(trainee.ref, { traineeContinuationIntent: decision, ...(decision === "decline" ? { onboardingStage: "initial_interview", lifecycleStage: "initial_interview" } : {}) });
    return outcome;
  });
  if (result?.status === "awaiting_quote" && result.seed) await notifyQuoteRequest(result.seed);
  return result;
}

/** A quote was issued from a request: link both ways. */
export async function linkQuoteRequest(requestId: string, offerId: string, actor: string) {
  const ref = adminDb.collection(QUOTE_REQUESTS).doc(requestId);
  await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data()?.status !== "pending") return;
    const traineeRef = adminDb.collection("trainees").doc(String(snap.data()?.traineeId || "-"));
    const trainee = await tx.get(traineeRef);
    const now = new Date().toISOString();
    tx.update(ref, { status: "quoted", offerId, quotedAt: now, quotedBy: actor, updatedAt: now });
    if (trainee.exists && intakeOpen(trainee.data()?.intake))
      tx.update(traineeRef, { "intake.status": "quote_sent", "intake.offerId": offerId, "intake.updatedAt": now, lifecycleStage: "contracting", onboardingStage: "contracting", updatedAt: now });
  });
}

/** Unguessable placeholder for the booking payload's password; ignored for a signed-in trainee's own booking. */
export const ignoredPassword = () => randomBytes(18).toString("base64url");
