export const runtime = "nodejs";
export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { requireFinance } from "@/lib/auth/serverAuth";
import { adminDb } from "@/lib/firebase/admin";
import { AGREEMENT_FILE_MAX, agreementEditable, type Offer } from "@/lib/agreements/model";
import {
  checkAgreementPdf, clientMeta, deleteAgreementFile, logEntry, newToken, offersCol, remindTraineeToSign, storeAgreementFile,
} from "@/lib/agreements/server";

const pagesLabel = (n: number) => (n === 1 ? "صفحة واحدة" : n === 2 ? "صفحتان" : n <= 10 ? `${n} صفحات` : `${n} صفحة`);
const LOCKED = { error: "LOCKED", message: "لا يمكن تغيير ملف الاتفاقية بعد توقيع المتدرب." };

/**
 * Finance uploads the trainee's own agreement as a PDF; it is signed instead of the built-in template.
 * If the trainee already accepted the quote, the agreement goes to them for signing straight away.
 */
export async function POST(req: NextRequest) {
  const finance = await requireFinance();
  if (!finance) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const form = await req.formData().catch(() => null);
  const id = String(form?.get("id") || "").slice(0, 100);
  const file = form?.get("file");
  if (!id || !(file instanceof File)) return NextResponse.json({ error: "INVALID", message: "اختر ملف الاتفاقية." }, { status: 400 });
  if (file.size > AGREEMENT_FILE_MAX) return NextResponse.json({ error: "TOO_LARGE", message: "حجم الملف أكبر من 4MB. صدّر الـ PDF بحجم أصغر ثم ارفعه." }, { status: 400 });
  const ref = offersCol().doc(id);
  const snap = await ref.get();
  if (!snap.exists) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (!agreementEditable(snap.data() as Offer)) return NextResponse.json(LOCKED, { status: 409 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const pages = await checkAgreementPdf(bytes);
  if (!pages) return NextResponse.json({ error: "NOT_PDF", message: "الملف ليس PDF صالحًا. احفظ ملف Word بصيغة PDF ثم ارفعه." }, { status: 400 });

  const actor = finance.user.email || "admin";
  const stored = await storeAgreementFile(id, bytes, file.name || "agreement.pdf", actor).catch((e) => {
    console.error("[agreements] store file", e);
    return null;
  });
  if (!stored) return NextResponse.json({ error: "STORAGE_FAILED", message: "تعذّر حفظ الملف الآن. حاول بعد قليل." }, { status: 503 });
  const now = new Date().toISOString();
  const { token, hash } = newToken();
  const result = await adminDb.runTransaction(async (tx) => {
    const o = { id, ...(await tx.get(ref)).data() } as Offer;
    if (!agreementEditable(o)) return { error: true as const };
    const release = o.status === "trainee_signing";
    const log = [...o.log, logEntry("agreement_uploaded", actor, finance.name, clientMeta(req.headers)), ...(release ? [logEntry("agreement_sent", actor, finance.name)] : [])];
    tx.update(ref, { agreementFile: stored, ...(release ? { agreementSentAt: now, traineeTokenHash: hash } : {}), log, updatedAt: now });
    return { previous: o.agreementFile || null, release, offer: { ...o, agreementFile: stored, log } as Offer };
  });
  if ("error" in result) {
    await deleteAgreementFile(stored);
    return NextResponse.json(LOCKED, { status: 409 });
  }
  await deleteAgreementFile(result.previous);
  let warning = "";
  if (result.release) {
    try { await remindTraineeToSign(result.offer, token); }
    catch (e) { console.error("[agreements] agreement email", e); warning = "رُفع الملف لكن تعذّر إرسال الإيميل. استخدم «إعادة الإرسال»."; }
  }
  return NextResponse.json({
    success: true, pages, warning,
    message: result.release ? `رُفعت الاتفاقية، ${pagesLabel(pages)}، وأُرسلت للمتدرب للتوقيع.` : `رُفعت الاتفاقية، ${pagesLabel(pages)}. تصل المتدرب للتوقيع مباشرة بعد موافقته على العرض.`,
  });
}

/** Removes the uploaded file before anyone signs: the offer goes back to the built-in template, held until finance sends it. */
export async function DELETE(req: NextRequest) {
  const finance = await requireFinance();
  if (!finance) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const id = String(req.nextUrl.searchParams.get("id") || "").slice(0, 100);
  const ref = offersCol().doc(id || "-");
  const actor = finance.user.email || "admin";
  const now = new Date().toISOString();
  const result = await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { error: "NOT_FOUND" as const };
    const o = { id, ...snap.data() } as Offer;
    if (!o.agreementFile) return { error: "NOT_FOUND" as const };
    if (!agreementEditable(o)) return { error: "LOCKED" as const };
    // The trainee's link stops showing the removed file; a new link goes out when finance sends an agreement again.
    tx.update(ref, { agreementFile: null, agreementSentAt: null, ...(o.status === "trainee_signing" ? { traineeTokenHash: "" } : {}), log: [...o.log, logEntry("agreement_file_removed", actor, finance.name, clientMeta(req.headers))], updatedAt: now });
    return { previous: o.agreementFile };
  });
  if ("error" in result) return NextResponse.json(result.error === "LOCKED" ? LOCKED : { error: "NOT_FOUND" }, { status: result.error === "LOCKED" ? 409 : 404 });
  await deleteAgreementFile(result.previous);
  return NextResponse.json({ success: true, message: "حُذف ملف الاتفاقية المرفوع." });
}
