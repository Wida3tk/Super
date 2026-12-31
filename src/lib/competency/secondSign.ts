import "server-only";

import { adminDb } from "@/lib/firebase/admin";
import { credentialValid, riyadhNow, secondSignDay, type Assessment, type Signature } from "./model";
import { boardOf, clinicalSigner, col, log, notify } from "./server";

/**
 * What the second signature needs beyond the supervisor's public record. The signature image, phone
 * and personal email stay in the database: the repository is public.
 */
export interface SignerProfile { auto?: boolean; nameEn?: string; email?: string; phone?: string; image?: string }

export async function signerProfile(supervisorId: string): Promise<SignerProfile | null> {
  const snap = await adminDb.collection("competencySigners").doc(supervisorId).get();
  return snap.exists ? (snap.data() as SignerProfile) : null;
}

/** The stored signature image, for the form. */
export async function signatureImage(supervisorId?: string) {
  if (!supervisorId) return null;
  const image = (await signerProfile(supervisorId))?.image;
  return image ? Buffer.from(image, "base64") : null;
}

/** Tells the admin a candidate finished and the case waits for a check and a send. */
export async function announceReady(a: Assessment) {
  await notify({
    to: process.env.ADMIN_EMAIL?.trim() || "", subject: `أنهى تقييم الكفاءة: ${a.name}`, greeting: "مرحبًا",
    lines: [`أنهى ${a.name} تقييم الكفاءة واكتمل التوقيعان على نموذج الساعات.`, "بقيت خطوة واحدة: مراجعة حالته ثم إرسال النموذج والمرفقات له."],
    action: { label: "مراجعة الحالة والإرسال", path: `/ar/admin/competency?assessment=${a.id}` },
  });
}

/**
 * Adds the clinical supervisor's signature to the forms the evaluator signed, dated the day after the
 * evaluator's signature. It waits for that day to come, so a form is never dated ahead, and it stops
 * when the clinical credential would not cover that date.
 */
export async function runSecondSignatures(): Promise<{ signed: number; blocked: number }> {
  const waiting = await col().where("stage", "==", "clinical").get();
  if (waiting.empty) return { signed: 0, blocked: 0 };
  const signer = await clinicalSigner();
  const profile = signer ? await signerProfile(signer.id) : null;
  if (!signer || !profile?.auto || !profile.nameEn || !profile.email) return { signed: 0, blocked: 0 };
  const today = riyadhNow().slice(0, 10);
  let signed = 0, blocked = 0;
  for (const doc of waiting.docs) {
    const day = secondSignDay(doc.data().verification?.evaluator?.signedAt);
    if (!day || day > today) continue;
    const now = new Date().toISOString();
    if (!signer.credentialNumber || !credentialValid(signer.credentialExpiresAt, day)) {
      blocked += 1;
      if (!doc.data().secondSignBlockedAt) {
        await doc.ref.update({ secondSignBlockedAt: now });
        await notify({
          to: process.env.ADMIN_EMAIL?.trim() || "", subject: "توقيع المشرف متوقف: الاعتماد منتهٍ", greeting: "مرحبًا",
          lines: [`نموذج ${doc.data().name} ينتظر توقيع ${signer.name}، واعتماده المسجل لا يغطي تاريخ التوقيع.`, "حدّثي تاريخ انتهاء الاعتماد في ملف المشرف، ويُضاف التوقيع تلقائيًا بعدها."],
          action: { label: "فتح تقييم الكفاءة", path: "/ar/admin/competency" },
        });
      }
      continue;
    }
    const sig: Signature = {
      name: profile.nameEn, credential: String(signer.credentialType || ""), board: boardOf(String(signer.credentialType || "")),
      number: String(signer.credentialNumber), expiresAt: String(signer.credentialExpiresAt), email: profile.email, phone: profile.phone || "",
      signedAt: day, by: signer.id,
    };
    const a = await adminDb.runTransaction(async (tx) => {
      const fresh = await tx.get(doc.ref);
      if (fresh.data()?.stage !== "clinical" || secondSignDay(fresh.data()?.verification?.evaluator?.signedAt) !== day) return null;
      tx.update(doc.ref, { stage: "send", "verification.clinical": sig, readyAt: now, secondSignBlockedAt: null, updatedAt: now });
      return { id: doc.id, ...fresh.data() } as Assessment;
    });
    if (!a) continue;
    signed += 1;
    await log(a.id, "clinical_signed", "system", { automatic: true, signer: signer.id, date: day });
    await announceReady(a);
  }
  return { signed, blocked };
}

/** For pages: a failure here never keeps the page from opening. */
export async function catchUpSecondSignatures() {
  try { await runSecondSignatures(); } catch (error) { console.error("competency second signature", error); }
}
