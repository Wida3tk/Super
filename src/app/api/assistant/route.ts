import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { getAuthenticatedAssistant } from "@/lib/auth/assistantAuth";
import { assistantCanAccessSupervisor, assistantCanAccessTrainee, assistantProfile, validDocumentId } from "@/lib/auth/assistantPolicy";
import { AssistantError, assistantAudit, liveAssistant, scopedTrainee } from "@/lib/auth/assistantOperations";
import { normalizeIdentityEmail, normalizeIdentityPhone } from "@/lib/identity/normalize";
import { offersSupervision } from "@/lib/admin/accountType";
import { INTAKE_LABEL, INTAKE_RECORDABLE, INTAKE_REMINDABLE, OWNER_LABEL, intakeCancellable, intakeFollowUp, intakeOpen, parseIntakeInput, type Intake } from "@/lib/onboarding/intake";
import { cancelIntake, followUpFacts, recordIntakeInterview, remindIntakeTrainee } from "@/lib/onboarding/intakeFollowUpServer";
import { openIntake } from "@/lib/onboarding/intakeServer";
import { inviteTrainee, resetTraineePassword } from "@/lib/auth/supervisorInvite";
import { sendAgreementEmail } from "@/lib/email/emailService";
import { assistantCompetencyBoard, assistantCreateCandidate, assistantLinkCandidate } from "@/lib/competency/assistant";
export const dynamic = "force-dynamic";
const emailValid = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const clean = (value: unknown, max = 200) => typeof value === "string" ? value.trim().slice(0, max) : "";
function page(query: FirebaseFirestore.Query, after: string) {
  let result = query.orderBy("__name__");
  if (after) result = result.startAfter(after);
  return result.limit(51).get();
}
export async function GET(req: NextRequest) {
  const user = await getAuthenticatedAssistant();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const id = req.nextUrl.searchParams.get("traineeId");
  if (id) {
    if (!validDocumentId(id)) return NextResponse.json({ error: "INVALID_DATA" }, { status: 400 });
    const record = await adminDb.collection("trainees").doc(id).get();
    if (!record.exists || !assistantCanAccessTrainee(user, record.data()!)) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    const [documents, requests, bookings, learnerRequests] = await Promise.all([
      adminDb.collection("supervisionDocuments").where("traineeId", "==", id).limit(50).get(),
      adminDb.collection("assistantRequests").where("traineeId", "==", id).limit(50).get(),
      adminDb.collection("bookings").where("studentEmail", "==", record.data()!.email).limit(30).get(),
      adminDb.collection("traineeRequests").where("traineeId", "==", id).limit(30).get(),
    ]);
    const data = record.data()!;
    let signIn = { exists: false, lastSignIn: "", created: "" };
    try {
      const identity = await adminAuth.getUserByEmail(String(data.email || "").trim().toLowerCase());
      const { lastSignInTime = "", creationTime = "" } = identity.metadata;
      // A sign-in stamped at creation is the account being made, not the trainee logging in.
      signIn = { exists: true, lastSignIn: lastSignInTime && lastSignInTime !== creationTime ? new Date(lastSignInTime).toISOString() : "", created: creationTime ? new Date(creationTime).toISOString() : "" };
    } catch { /* no sign-in account yet */ }
    const account = { ...signIn, status: String(data.accountStatus || ""), invitedAt: String(data.invitedAt || ""), resetSentAt: String(data.passwordResetSentAt || ""),
      inviteExpiresAt: String(data.inviteExpiresAt || "") };
    return NextResponse.json({ trainee: assistantProfile(id, record.data()!), account,
      documents: documents.docs.map(d => ({ id: d.id, title: d.data().title || d.data().fileName || "مستند", status: d.data().status, canDownload: d.data().uploadedByAssistant != null })),
      requests: requests.docs.map(d => ({ id: d.id, action: d.data().action, status: d.data().status, proposal: d.data().proposal, note: d.data().note, resolution: d.data().resolution })),
      bookings: bookings.docs.map(d => ({ id: d.id, date: d.data().date || "", time: d.data().time || d.data().startTime || "", status: d.data().status || "" })),
      learnerRequests: learnerRequests.docs.map(d => ({ id: d.id, type: d.data().type || d.data().action || "طلب متدرب", status: d.data().status || "" })),
    }, { headers: { "Cache-Control": "no-store" } });
  }
  if (req.nextUrl.searchParams.get("competency") === "1") return NextResponse.json(await assistantCompetencyBoard(user), { headers: { "Cache-Control": "no-store" } });
  if (req.nextUrl.searchParams.get("intakes") === "1") return NextResponse.json({ intakes: await intakeBoard(user) }, { headers: { "Cache-Control": "no-store" } });
  const after = req.nextUrl.searchParams.get("after") || "", createdAfter = req.nextUrl.searchParams.get("createdAfter") || "";
  if ([after, createdAfter].some(value => value && !validDocumentId(value))) return NextResponse.json({ error: "INVALID_DATA" }, { status: 400 });
  const regular = user.scope === "all" ? adminDb.collection("trainees") : adminDb.collection("trainees").where("currentSupervisorId", "in", user.supervisorIds);
  const [assigned, created, providers] = await Promise.all([
    req.nextUrl.searchParams.get("assignedDone") === "1" ? { docs: [] } : page(regular, after),
    user.scope === "supervisors" && req.nextUrl.searchParams.get("createdDone") !== "1" ? page(adminDb.collection("trainees").where("createdByAssistant", "==", user.id), createdAfter) : null,
    user.scope === "all" ? adminDb.collection("supervisors").limit(200).get() : adminDb.getAll(...user.supervisorIds.map(id => adminDb.collection("supervisors").doc(id))),
  ]);
  const records = [...new Map([...assigned.docs.slice(0, 50), ...(created?.docs.slice(0, 50) || [])].map(d => [d.id, d])).values()];
  return NextResponse.json({ trainees: records.filter(d => assistantCanAccessTrainee(user, d.data())).map(d => assistantProfile(d.id, d.data())),
    supervisors: (Array.isArray(providers) ? providers : providers.docs).filter(d => d.exists && d.data()?.isActive !== false && offersSupervision(d.data()))
      .map(d => ({ id: d.id, name: String(d.data()?.name || ""), email: String(d.data()?.email || "") })),
    after: assigned.docs.length > 50 ? assigned.docs[49].id : null,
    createdAfter: created && created.docs.length > 50 ? created.docs[49].id : null,
  }, { headers: { "Cache-Control": "no-store" } });
}
const OFFER_STEP: Record<string, string> = {
  quote_sent: "أُرسل العرض، بانتظار قبول المتدرب", trainee_signing: "قبل العرض، بانتظار الاتفاقية وتوقيعها",
  supervisor_signing: "وقّع المتدرب، بانتظار توقيع المشرف", payment_pending: "وقّع الطرفان، بانتظار السداد",
  admin_review: "بانتظار تأكيد السداد", approved: "مدفوع وفُعّلت الخدمة", cancelled: "أُلغي العرض",
};
/** Paid interview requests in the assistant's scope, where each one stands and on whom it waits, without any amounts. */
async function intakeBoard(user: NonNullable<Awaited<ReturnType<typeof getAuthenticatedAssistant>>>) {
  const snap = await adminDb.collection("trainees").where("intake.paid", "==", true).limit(300).get();
  const rows = snap.docs.filter((d) => assistantCanAccessTrainee(user, d.data()));
  const supIds = [...new Set(rows.map((d) => String(d.data().currentSupervisorId || (d.data().intake as Intake).interviewSupervisorId || "")).filter(Boolean))];
  const [facts, sups] = await Promise.all([
    followUpFacts(rows),
    supIds.length ? adminDb.getAll(...supIds.map((id) => adminDb.collection("supervisors").doc(id))) : [],
  ]);
  const supName = new Map(sups.map((d) => [d.id, String(d.data()?.name || "")]));
  const now = new Date();
  return rows.map((d) => {
    const data = d.data(), intake = data.intake as Intake & { manualReminderAt?: string; autoReminder?: { status: string; count: number; at: string }; cancelReason?: string };
    const f = facts.get(d.id);
    const offer = f?.offerStatus || "";
    const open = intakeOpen(intake);
    const step = intake.status === "activated" ? "مدفوع وفُعّلت الخدمة"
      : intake.status === "quote_sent" && offer === "trainee_signing" && f?.agreementHeld ? "قبل العرض، بانتظار إرسال الاتفاقية"
      : offer && intake.status === "quote_sent" ? OFFER_STEP[offer] || INTAKE_LABEL.quote_sent : INTAKE_LABEL[intake.status] || intake.status;
    const followUp = open && f ? intakeFollowUp(f, now) : null;
    const auto = intake.autoReminder?.status === intake.status ? intake.autoReminder : null;
    return { id: d.id, name: String(data.name || ""), email: String(data.email || ""), orderRef: intake.orderRef, status: intake.status, step,
      license: String(data.license || ""), serviceType: data.serviceType === "post_license" ? "post_license" : "fieldwork",
      open, supervisorName: supName.get(String(data.currentSupervisorId || intake.interviewSupervisorId || "")) || "",
      createdAt: intake.createdAt, updatedAt: intake.updatedAt,
      followUp: followUp ? { late: followUp.late, owner: followUp.owner, ownerLabel: OWNER_LABEL[followUp.owner], reason: followUp.reason, days: followUp.days } : null,
      bookingDate: f?.bookingDate || "",
      supervisorScope: intake.supervisorScope, supervisorIds: intake.supervisorScope === "all" ? [] : intake.supervisorIds || [],
      bookedSupervisorId: intake.status === "interview_booked" ? String(intake.interviewSupervisorId || "") : "",
      can: {
        remind: open && INTAKE_REMINDABLE.includes(intake.status),
        record: open && INTAKE_RECORDABLE.includes(intake.status) && (intake.status !== "interview_booked" || !!followUp?.late),
        cancel: open && !!f && intakeCancellable(f),
      },
      lastReminder: [intake.manualReminderAt || "", auto?.at || ""].sort().pop() || "",
      autoReminders: auto?.count || 0,
      cancelReason: intake.status === "cancelled" ? String(intake.cancelReason || "") : "",
    };
  }).sort((a, b) => Number(b.open) - Number(a.open) || Number(!!b.followUp?.late) - Number(!!a.followUp?.late) || String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

const RESEND_MINUTES = 10;
/**
 * Activation or password-setup email for a trainee in scope, picked individually by the assistant.
 * The assistant never sees or sets a password: the trainee chooses it from the link.
 */
async function accountEmail(user: NonNullable<Awaited<ReturnType<typeof getAuthenticatedAssistant>>>, traineeId: string, kind: "invite" | "reset") {
  const record = await adminDb.runTransaction(async tx => scopedTrainee(tx, user, traineeId));
  const data = record.data()!;
  const email = String(data.email || "").trim().toLowerCase();
  if (!email.includes("@")) throw new AssistantError("MISSING_EMAIL", 400);
  // Trainees of withdrawn supervisors receive no email.
  if (data.currentSupervisorId) {
    const supervisor = await adminDb.collection("supervisors").doc(String(data.currentSupervisorId)).get();
    if (supervisor.data()?.isActive === false) throw new AssistantError("SUPERVISOR_WITHDRAWN", 409);
  }
  const last = String((kind === "reset" ? data.passwordResetSentAt : data.invitedAt) || "");
  if (last && Date.now() - Date.parse(last) < RESEND_MINUTES * 60000) throw new AssistantError("SENT_RECENTLY", 429);
  let hasAccount = true;
  try { await adminAuth.getUserByEmail(email); } catch (error: any) { if (error.code !== "auth/user-not-found") throw error; hasAccount = false; }
  if (kind === "reset" && !hasAccount) throw new AssistantError("NO_ACCOUNT", 409);
  const account = { id: record.id, name: String(data.name || ""), email, currentSupervisorId: data.currentSupervisorId || null, authUid: data.authUid };
  if (kind === "invite") await inviteTrainee(account);
  else await resetTraineePassword(account, link => sendAgreementEmail({
    to: email, subject: "تعيين كلمة مرور جديدة | سلوكيرا", title: `أهلًا ${account.name}`,
    paragraphs: ["وصلنا طلب لتعيين كلمة مرور جديدة لحسابك في واجهة الإشراف الموحدة.", "اضغط الزر واختر كلمة المرور الجديدة. الرابط صالح لمدة 14 يومًا، وإن لم تطلب ذلك فتجاهل الرسالة."],
    button: { label: "تعيين كلمة المرور", url: link },
  }));
  await adminDb.runTransaction(async tx => assistantAudit(tx, user, kind === "invite" ? "assistant_invite_sent" : "assistant_password_reset_sent", record.id, { email }));
  return { message: kind === "invite" ? `أُرسل بريد التفعيل إلى ${email}.` : `أُرسل رابط تعيين كلمة المرور إلى ${email}.` };
}

export async function POST(req: NextRequest) {
  const user = await getAuthenticatedAssistant();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const body = await req.json();
  const allowed: Record<string, string[]> = { intake: ["action", "name", "email", "phone", "license", "serviceType", "orderRef", "supervisorScope", "supervisorIds", "interviewDone", "interviewSupervisorId", "wantsToContinue"], create: ["action", "name", "email", "phone", "license", "supervisorId"], phone: ["action", "traineeId", "phone"], invite: ["action", "traineeId"], reset: ["action", "traineeId"], competency_link: ["action", "candidateId", "evaluatorId"], competency_create: ["action", "name", "email", "phone", "track", "paidAt", "evaluatorId"], intake_remind: ["action", "traineeId"], intake_cancel: ["action", "traineeId", "reason"], intake_interview: ["action", "traineeId", "supervisorId", "wantsToContinue"], request: ["action", "traineeId", "requestType", "proposal", "note"] };
  if (!body || typeof body.action !== "string" || !Object.prototype.hasOwnProperty.call(allowed, body.action) || Object.keys(body).some(key => !allowed[body.action].includes(key))) return NextResponse.json({ error: "ACTION_NOT_ALLOWED" }, { status: 403 });
  if (body.action === "competency_link" ? !validDocumentId(body.candidateId) || !validDocumentId(body.evaluatorId) : !["create", "intake", "competency_create"].includes(body.action) && !validDocumentId(body.traineeId)) return NextResponse.json({ error: "INVALID_DATA" }, { status: 400 });
  try {
    if (body.action === "intake") {
      const parsed = parseIntakeInput(body);
      if ("error" in parsed) throw new AssistantError(parsed.error, 400);
      const result = await openIntake(user, parsed.value);
      return NextResponse.json({ success: true, id: result.traineeId, status: result.status, attached: result.attached, emailed: result.emailed });
    }
    if (body.action === "create") {
      const name = clean(body.name), email = normalizeIdentityEmail(body.email), phone = normalizeIdentityPhone(body.phone);
      if (!name || !emailValid(email) || !phone || !["QASP-S", "QBA"].includes(body.license) || !validDocumentId(body.supervisorId) || email === process.env.ADMIN_EMAIL?.trim().toLowerCase() || email === user.email)
        throw new AssistantError("INVALID_DATA", 400);
      try {
        const identity = await adminAuth.getUserByEmail(email);
        if (identity.customClaims?.role === "administrative_assistant") throw new AssistantError("EMAIL_EXISTS", 409);
      } catch (error: any) { if (error.code !== "auth/user-not-found") throw error; }
      const ref = adminDb.collection("trainees").doc();
      await adminDb.runTransaction(async tx => {
        const live = await liveAssistant(tx, user);
        if (!assistantCanAccessSupervisor(live, body.supervisorId)) throw new AssistantError("FORBIDDEN");
        const [duplicates, provider, providerEmail] = await Promise.all([
          tx.get(adminDb.collection("trainees").where("email", "==", email).limit(1)),
          tx.get(adminDb.collection("supervisors").doc(body.supervisorId)),
          tx.get(adminDb.collection("supervisors").where("email", "==", email).limit(1)),
        ]);
        const identity = adminDb.collection("identityKeys").doc(`email_${createHash("sha256").update(email).digest("hex")}`);
        const emailKey = await tx.get(identity);
        const phoneIdentity = adminDb.collection("identityKeys").doc(`phone_${createHash("sha256").update(phone).digest("hex")}`);
        const [phoneKey, phones] = await Promise.all([tx.get(phoneIdentity), tx.get(adminDb.collection("trainees").where("phone", "==", phone).limit(1))]);
        if (!duplicates.empty || !providerEmail.empty || emailKey.exists) throw new AssistantError("EMAIL_EXISTS", 409);
        if (phoneKey.exists || !phones.empty) throw new AssistantError("PHONE_EXISTS", 409);
        if (!provider.exists || provider.data()?.isActive === false || provider.data()?.accountType === "consultant") throw new AssistantError("INVALID_SCOPE", 400);
        const now = new Date().toISOString();
        tx.create(ref, { name, email, phone, license: body.license, status: "onboarding", lifecycleStage: "initial_interview", onboardingStage: "initial_interview",
          serviceAccessEnabled: false, currentSupervisorId: null, createdByAssistant: user.id,
          requiredHours: body.license === "QBA" ? 2000 : 1000, fieldworkTargetHours: body.license === "QBA" ? 2000 : 1000,
          supervisionTargetHours: body.license === "QBA" ? 100 : 50, totalHours: 0, totalIndividualHours: 0, totalGroupHours: 0, createdAt: now, updatedAt: now });
        tx.create(identity, { kind: "email", value: email, traineeId: ref.id });
        tx.create(phoneIdentity, { kind: "phone", value: phone, traineeId: ref.id });
        tx.create(adminDb.collection("assistantRequests").doc(), { traineeId: ref.id, action: "assign_supervisor", proposal: body.supervisorId, note: "إسناد المتدرب المضاف بواسطة المساعد",
          createdBy: user.id, createdByName: user.name, status: "pending", createdAt: now });
        tx.create(adminDb.collection("traineeLifecycleTransitions").doc(), { traineeId: ref.id, fromStage: null, toStage: "initial_interview", reason: "إضافة متدرب بواسطة مساعد إداري",
          changedAt: now, changedMonth: now.slice(0, 7), changedBy: user.id });
        assistantAudit(tx, user, "assistant_trainee_created", ref.id, { supervisorRequested: body.supervisorId });
      });
      return NextResponse.json({ success: true, id: ref.id });
    }
    if (body.action === "competency_create") return NextResponse.json({ success: true, ...(await assistantCreateCandidate(user, body)) });
    if (body.action === "competency_link") {
      const { first } = await assistantLinkCandidate(user, body.candidateId, body.evaluatorId);
      return NextResponse.json({ success: true, message: first ? "أُسند المتدرب للمقيّم، ووصله بريد بدء الخدمة وإنشاء كلمة المرور." : "نُقل المتدرب للمقيّم الجديد، ووصل المقيّم إشعار." });
    }
    if (body.action === "intake_remind") return NextResponse.json({ success: true, ...(await remindIntakeTrainee(user, body.traineeId)) });
    if (body.action === "intake_cancel") {
      const reason = clean(body.reason, 300);
      if (!reason) throw new AssistantError("REASON_REQUIRED", 400);
      return NextResponse.json({ success: true, ...(await cancelIntake(user, body.traineeId, reason)) });
    }
    if (body.action === "intake_interview") {
      if (!validDocumentId(body.supervisorId) || typeof body.wantsToContinue !== "boolean") throw new AssistantError("INVALID_DATA", 400);
      return NextResponse.json({ success: true, ...(await recordIntakeInterview(user, body.traineeId, body.supervisorId, body.wantsToContinue)) });
    }
    if (body.action === "invite" || body.action === "reset") {
      const result = await accountEmail(user, body.traineeId, body.action);
      return NextResponse.json({ success: true, ...result });
    }
    await adminDb.runTransaction(async tx => {
      const trainee = await scopedTrainee(tx, user, body.traineeId);
      if (body.action === "phone") {
        const phone = normalizeIdentityPhone(body.phone);
        if (typeof body.phone !== "string" || !phone) throw new AssistantError("INVALID_DATA", 400);
        const identity = adminDb.collection("identityKeys").doc(`phone_${createHash("sha256").update(phone).digest("hex")}`);
        const owner = await tx.get(identity);
        const duplicates = await tx.get(adminDb.collection("trainees").where("phone", "==", phone).limit(2));
        const oldPhone = normalizeIdentityPhone(trainee.data()?.phone);
        const oldIdentity = oldPhone && oldPhone !== phone ? adminDb.collection("identityKeys").doc(`phone_${createHash("sha256").update(oldPhone).digest("hex")}`) : null;
        const oldOwner = oldIdentity ? await tx.get(oldIdentity) : null;
        if ((owner.exists && owner.data()?.traineeId !== trainee.id) || duplicates.docs.some(d => d.id !== trainee.id)) throw new AssistantError("PHONE_EXISTS", 409);
        tx.set(identity, { kind: "phone", value: phone, traineeId: trainee.id });
        if (oldIdentity && oldOwner?.data()?.traineeId === trainee.id) tx.delete(oldIdentity);
        tx.update(trainee.ref, { phone, updatedAt: new Date().toISOString() });
        assistantAudit(tx, user, "assistant_contact_updated", trainee.id, { before: { phone: trainee.data()?.phone || "" }, after: { phone } });
      } else {
        if (!["assign_supervisor", "change_status", "update_identity", "follow_up"].includes(body.requestType) || typeof body.note !== "string" || !body.note.trim() || body.note.length > 1000 || typeof body.proposal !== "string" || !body.proposal.trim() || body.proposal.length > 500)
          throw new AssistantError("INVALID_DATA", 400);
        if (body.requestType === "assign_supervisor" && !assistantCanAccessSupervisor(user, body.proposal)) throw new AssistantError("FORBIDDEN");
        tx.create(adminDb.collection("assistantRequests").doc(), { traineeId: trainee.id, action: body.requestType, proposal: body.proposal.trim(), note: body.note.trim(),
          createdBy: user.id, createdByName: user.name, status: "pending", createdAt: new Date().toISOString() });
        assistantAudit(tx, user, "assistant_request_created", trainee.id, { action: body.requestType });
      }
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof AssistantError ? error.message : "OPERATION_FAILED" }, { status: error instanceof AssistantError ? error.status : 503 });
  }
}
