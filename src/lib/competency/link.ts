import { TRACK_LABEL, type Assessment } from "./model";
import { candidateInviteLink, clinicalSigner, col, log, notify, supervisorById } from "./server";
import { driveClient, ensureCandidateFolder, syncFolderReaders } from "./drive";

/** Folder for the candidate's files, readable by the evaluator and the clinical supervisor only. */
async function shareFolder(a: Assessment, evaluatorEmail?: string) {
  const drive = driveClient();
  const folderId = await ensureCandidateFolder(drive, a.id, a.name);
  const clinical = await clinicalSigner();
  await syncFolderReaders(drive, folderId, [evaluatorEmail, clinical?.email]);
  return folderId;
}

/** Links a candidate to an evaluator (admin or administrative assistant); the first link invites the candidate. */
export async function linkEvaluator(a: Assessment, evaluatorId: string, adminEmail: string) {
  const evaluator = await supervisorById(evaluatorId);
  if (!evaluator || evaluator.isActive === false || evaluator.competencyEvaluator !== true) return { error: "NOT_AN_EVALUATOR" };
  let folderId: string;
  try { folderId = await shareFolder(a, evaluator.email); }
  catch (error) { console.error("competency drive", error); return { error: "DRIVE_FAILED" }; }
  const now = new Date().toISOString();
  const first = !a.evaluatorId;
  const update: Record<string, unknown> = { evaluatorId, driveFolderId: folderId, updatedAt: now };
  if (a.stage === "new") update.stage = "upload";
  // Moving to another evaluator while a review waits: the new one has the full 5 working days.
  if (!first && a.stage === "review") update.reviewDueFrom = now.slice(0, 10);
  let inviteLink = "";
  if (first) {
    const invite = await candidateInviteLink(a.email, a.name);
    update.authUid = invite.uid;
    update.invitedAt = now;
    inviteLink = invite.link;
    await notify({
      to: a.email, subject: "بدء خدمة تقييم الكفاءة في واجهة الإشراف الموحدة | سلوكيرا", greeting: `مرحبًا ${a.name}`,
      lines: [`أهلًا بك في خدمة تقييم الكفاءة لأخصائي تحليل السلوك (${TRACK_LABEL[a.track]}). المقيّم: ${evaluator.name}.`, "الخطوة الأولى: إنشاء كلمة المرور من الزر أدناه، ثم الدخول إلى صفحة الخدمة لتعبئة الإقرار والبيانات ورفع المتطلبات.", "مدة الخدمة 3 أشهر من تاريخ التسجيل والدفع."],
      action: { label: "إنشاء كلمة المرور", url: invite.link },
    });
  }
  await col().doc(a.id).update(update);
  await notify({
    to: evaluator.email, subject: `متدرب جديد لتقييم الكفاءة: ${a.name}`, greeting: `مرحباً ${evaluator.name}`,
    lines: [`رُبط بك ${a.name} في تقييم الكفاءة (${TRACK_LABEL[a.track]}). ستصلك رسالة عندما يرسل المتطلبات للمراجعة.`],
    action: { label: "فتح تقييمات الكفاءة", path: "/ar/supervisor-dashboard?section=competency" },
  });
  await log(a.id, first ? "linked" : "relinked", adminEmail, { evaluatorId });
  return { inviteLink };
}

