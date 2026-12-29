import "server-only";

import { adminDb } from "@/lib/firebase/admin";
import { sendCompetencyCompletionEmail } from "@/lib/email/emailService";
import type { Assessment } from "./model";
import { col, log, supervisorById } from "./server";
import { competencyAsset, fieldworkFormPdf } from "./formPdf";
import { signatureImage } from "./secondSign";

export async function signedForm(a: Assessment) {
  return fieldworkFormPdf(a, a.verification?.clinical ? await signatureImage(a.verification.clinical.by) : null);
}

/**
 * The «passed» email: the signed form, the background attestation and the QABA registration guide.
 * A trial goes to the admin only and changes nothing.
 */
export async function sendCompletion(a: Assessment, by: string, trialTo?: string): Promise<{ error: string } | { ok: true }> {
  const clinical = a.verification?.clinical;
  if (!clinical || !a.verification?.evaluator) return { error: "NOT_SIGNED" };
  if (!a.intake?.nameEn) return { error: "NAME_EN_REQUIRED" };
  const guide = (await adminDb.collection("competencySigners").doc("registration-guide").get()).data();
  if (!guide?.content) return { error: "GUIDE_MISSING" };
  const name = a.intake?.nameAr || a.name;
  const form = await signedForm(a);
  const email = {
    name, supervisor: { name: clinical.name, email: clinical.email },
    attachments: [
      { filename: `1- نموذج الساعات - ${name}.pdf`, content: form.toString("base64") },
      { filename: "2- QABA-Background-Attestation-FORM.pdf", content: competencyAsset("background-attestation.pdf").toString("base64") },
      { filename: `3- ${guide.fileName}`, content: String(guide.content) },
    ],
  };
  if (trialTo) {
    try { await sendCompetencyCompletionEmail({ ...email, to: trialTo, trial: true }); } catch (error) { console.error("competency completion trial", error); return { error: "EMAIL_FAILED" }; }
    return { ok: true };
  }
  const now = new Date().toISOString();
  // Claimed first, so a double click never sends twice; a failed email puts the case back.
  const claimed = await adminDb.runTransaction(async (tx) => {
    const ref = col().doc(a.id);
    if ((await tx.get(ref)).data()?.stage !== "send") return false;
    tx.update(ref, { stage: "done", completedAt: now, sentBy: by, updatedAt: now });
    return true;
  });
  if (!claimed) return { error: "WRONG_STAGE" };
  try {
    const cc = String((await supervisorById(clinical.by))?.email || "");
    await sendCompetencyCompletionEmail({ ...email, to: a.email, cc: cc || undefined });
  } catch (error) {
    console.error("competency completion email", error);
    await col().doc(a.id).update({ stage: "send", completedAt: null, sentBy: null, updatedAt: new Date().toISOString() });
    return { error: "EMAIL_FAILED" };
  }
  await log(a.id, "completion_sent", by, { to: a.email });
  return { ok: true };
}
