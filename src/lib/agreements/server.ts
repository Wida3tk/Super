import "server-only";

import crypto from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { adminDb, adminStorage } from "@/lib/firebase/admin";
import { sendAgreementEmail } from "@/lib/email/emailService";
import { saveAgreementPdf } from "@/lib/drive/supervisionDrive";
import { initialTargets } from "@/lib/postLicense";
import { ADMIN_EMAIL, AGREEMENT_FILE_MAX, AGREEMENT_ON_HOLD, agreementHeld, type AgreementFile, documentNumber, reminderDue, REMINDER_MAX, installmentSchedule, LICENSES, paidTotal, totals, type Installment, type LogEntry, type Offer } from "./model";
import { ACCOUNTANTS } from "@/lib/auth/accountantPolicy";
import { inviteTrainee } from "@/lib/auth/supervisorInvite";
import { credentialRules } from "@/lib/qaba/compliance";
import { agreementHeaderFooter, agreementHtml, quoteHtml, signaturePageHtml } from "./templates";
import { htmlToPdf, loadAssets } from "./pdf";

export const offersCol = () => adminDb.collection("supervisionOffers");
const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://spv.sulukera.com";

export const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");
export function newToken() {
  const token = crypto.randomBytes(24).toString("base64url");
  return { token, hash: hashToken(token) };
}
export const signLink = (token: string) => `${APP_URL}/ar/agreement?t=${encodeURIComponent(token)}`;
export const adminLink = () => `${APP_URL}/ar/admin/agreements`;
export const financeLink = () => `${APP_URL}/ar/finance`;
export const plansCol = () => adminDb.collection("financialPlans");
export const riyadhDay = (iso?: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(iso ? new Date(iso) : new Date());

/** Whoever follows payments: the admin inbox and every active accountant. */
export async function financeEmails() {
  try {
    const snap = await adminDb.collection(ACCOUNTANTS).where("active", "==", true).get();
    const emails = snap.docs.map((d) => String(d.data().email || "").trim().toLowerCase()).filter(Boolean);
    return [...new Set([ADMIN_EMAIL, ...emails])];
  } catch {
    return [ADMIN_EMAIL];
  }
}

/** Next quote/agreement sequence for the year, shared by both numbers. */
export async function nextSequence(year: number) {
  const ref = adminDb.collection("supervisionOfferCounters").doc(String(year));
  return adminDb.runTransaction(async (tx) => {
    const seq = Number((await tx.get(ref)).data()?.seq || 0) + 1;
    tx.set(ref, { seq, updatedAt: new Date().toISOString() });
    return seq;
  });
}
export const numbersFor = (year: number, seq: number) => ({ quoteNo: documentNumber("Q", year, seq), agreementNo: documentNumber("A", year, seq) });

/** Finds an offer by a trainee or supervisor link. */
export async function offerByToken(token: string): Promise<{ offer: Offer; role: "trainee" | "supervisor" } | null> {
  if (!token || token.length < 20 || token.length > 100) return null;
  const hash = hashToken(token);
  for (const role of ["trainee", "supervisor"] as const) {
    const snap = await offersCol().where(`${role}TokenHash`, "==", hash).limit(1).get();
    const doc = snap.docs[0];
    if (doc) return { offer: { id: doc.id, ...doc.data() } as Offer, role };
  }
  return null;
}

/** A short, readable device description and the caller's IP for the signing log. */
export function clientMeta(headers: Headers) {
  const ua = headers.get("user-agent") || "";
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : "جهاز آخر";
  const browser = /Edg\//.test(ua) ? "Edge" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /Firefox|FxiOS/.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "متصفح";
  const ip = (headers.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 45);
  return { ua: `${os} · ${browser}`, ip };
}

export const logEntry = (e: string, by: string, who: string, meta?: { ua?: string; ip?: string }): LogEntry => ({
  e,
  at: new Date().toISOString(),
  by,
  who,
  ...(meta?.ua ? { ua: meta.ua } : {}),
  ...(meta?.ip ? { ip: meta.ip } : {}),
});

/** A stable fingerprint of what was agreed and signed. */
export function fingerprint(o: Offer) {
  const core = {
    agreementNo: o.agreementNo, quoteNo: o.quoteNo, trainee: o.trainee, supervisor: o.supervisor, pricing: o.pricing,
    traineeSignature: o.traineeSignature, traineeSignedAt: o.traineeSignedAt,
    supervisorSignature: o.supervisorSignature, supervisorSignedAt: o.supervisorSignedAt, approvedAt: o.approvedAt,
    // An uploaded agreement is bound by its file hash; template offers keep their earlier fingerprint.
    ...(o.agreementFile ? { agreementFileSha256: o.agreementFile.sha256 } : {}),
  };
  return crypto.createHash("sha256").update(JSON.stringify(core)).digest("hex");
}

export const renderQuotePdf = (o: Offer) => htmlToPdf(quoteHtml(o, loadAssets()));
export async function renderAgreementPdf(o: Offer) {
  if (!o.agreementFile) return htmlToPdf(agreementHtml(o, loadAssets()), agreementHeaderFooter(loadAssets()));
  // An uploaded agreement: the file as finance uploaded it, then the signature page with the running header and footer.
  const [original, signatures] = await Promise.all([readAgreementFile(o.agreementFile), htmlToPdf(signaturePageHtml(o, loadAssets()), signaturePageChrome())]);
  const merged = await PDFDocument.load(original, { ignoreEncryption: true });
  const extra = await PDFDocument.load(signatures);
  for (const page of await merged.copyPages(extra, extra.getPageIndices())) merged.addPage(page);
  merged.setTitle(`اتفاقية خدمة الإشراف ${o.agreementNo}`);
  return merged.save();
}

/** The agreement's running header and footer, without page numbers that would count only the appended pages. */
function signaturePageChrome() {
  const chrome = agreementHeaderFooter(loadAssets());
  return { ...chrome, footer: chrome.footer.replace(/<span><span class="pageNumber"><\/span> \/ <span class="totalPages"><\/span><\/span>/, "") };
}

// ---- Agreement files uploaded by finance ----------------------------------------------------

const agreementFilePath = (offerId: string) => `supervision-agreements/${offerId}/${crypto.randomUUID()}.pdf`;

/** Checks an upload is a readable PDF, so a signer never gets a broken document. Returns the page count. */
export async function checkAgreementPdf(bytes: Uint8Array) {
  if (bytes.length < 100 || bytes.length > AGREEMENT_FILE_MAX) return null;
  if (Buffer.from(bytes.subarray(0, 1024)).toString("latin1").indexOf("%PDF-") < 0) return null;
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    return doc.getPageCount() > 0 ? doc.getPageCount() : null;
  } catch {
    return null;
  }
}

export async function storeAgreementFile(offerId: string, bytes: Uint8Array, name: string, by: string): Promise<AgreementFile> {
  const path = agreementFilePath(offerId);
  await adminStorage.bucket().file(path).save(Buffer.from(bytes), { contentType: "application/pdf", resumable: false, metadata: { metadata: { offerId } } });
  return { path, name: name.slice(0, 200), size: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), uploadedAt: new Date().toISOString(), uploadedBy: by };
}

export async function readAgreementFile(file: AgreementFile) {
  const [buffer] = await adminStorage.bucket().file(file.path).download();
  if (crypto.createHash("sha256").update(buffer).digest("hex") !== file.sha256) throw new Error("agreement file changed in storage");
  return new Uint8Array(buffer);
}

/** Old files are kept only while nothing references them: called after a replace or remove. */
export async function deleteAgreementFile(file?: AgreementFile | null) {
  if (!file) return;
  try { await adminStorage.bucket().file(file.path).delete(); } catch (e) { console.error("[agreements] delete file", e); }
}
export const quoteFileName = (o: Offer) => `عرض سعر خدمة الإشراف - ${o.trainee.name} - ${o.quoteNo}.pdf`;
export const agreementFileName = (o: Offer) => `اتفاقية خدمة الإشراف - ${o.trainee.name} & ${o.supervisor.name} - ${o.agreementNo}.pdf`;
const attach = (name: string, pdf: Uint8Array) => ({ filename: name, content: Buffer.from(pdf).toString("base64") });

/** Saves a PDF to Drive without blocking the flow: a failure is recorded for the admin to retry. */
async function toDrive(o: Offer, kind: "quote" | "agreement", pdf: Uint8Array) {
  try {
    const file = await saveAgreementPdf({ fileName: kind === "quote" ? quoteFileName(o) : agreementFileName(o), pdf, offerId: o.id, kind });
    await offersCol().doc(o.id).update(kind === "quote" ? { driveQuoteFileId: file.id, driveError: null } : { driveAgreementFileId: file.id, driveError: null });
    return file.id;
  } catch (e) {
    console.error(`[agreements] drive ${kind} ${o.id}:`, e);
    await offersCol().doc(o.id).update({ driveError: `${kind}: ${String((e as Error)?.message || e).slice(0, 300)}` });
    return null;
  }
}

const safeMail = async (label: string, send: () => Promise<void>) => {
  try {
    await send();
  } catch (e) {
    console.error(`[agreements] email ${label}:`, e);
  }
};

// ---- Notifications for each step ----------------------------------------------------------

export async function notifyQuoteSent(o: Offer, token: string) {
  const t = totals(o.pricing);
  await sendAgreementEmail({
    to: o.trainee.email,
    subject: `عرض سعر خدمة الإشراف | ${o.quoteNo}`,
    title: `أهلًا ${o.trainee.name}`,
    paragraphs: [
      o.pricing.service === "post_license" ? `جهّزنا لك عرض سعر خدمة الإشراف بعد الرخصة 5% لرخصة ${LICENSES[o.pricing.license].label}.` : `جهّزنا لك عرض سعر خدمة الإشراف لرخصة ${LICENSES[o.pricing.license].label}.`,
      `القسط الشهري ${t.monthly.toLocaleString("en-US")} ر.س على ${o.pricing.months} شهرًا، شاملًا الضريبة.`,
      AGREEMENT_ON_HOLD && !o.agreementFile
        ? "اطّلع على العرض ووقّع موافقتك عليه، وبعدها نرسل لك اتفاقية الإشراف للتوقيع."
        : "اطّلع على العرض ووقّع موافقتك عليه، وبعدها تظهر لك اتفاقية الإشراف للتوقيع في نفس الصفحة.",
    ],
    button: { label: "اطّلع على العرض", url: signLink(token) },
  });
}

export async function afterQuoteAccepted(o: Offer, token: string) {
  const held = agreementHeld(o);
  const pdf = await renderQuotePdf(o);
  await toDrive(o, "quote", pdf);
  await safeMail("quote accepted", () =>
    sendAgreementEmail({
      to: o.trainee.email,
      subject: `نسخة من عرض السعر الموقّع | ${o.quoteNo}`,
      title: "شكرًا لموافقتك على العرض",
      paragraphs: ["نرفق لك نسخة من عرض السعر الموقّع.", held ? "الخطوة التالية: نرسل لك اتفاقية الإشراف للتوقيع قريبًا." : "الخطوة التالية: توقيع اتفاقية الإشراف من نفس الرابط."],
      ...(held ? {} : { button: { label: "وقّع الاتفاقية", url: signLink(token) } }),
      attachments: [attach(quoteFileName(o), pdf)],
    }),
  );
  const to = held ? await financeEmails() : ADMIN_EMAIL;
  await safeMail("quote accepted admin", () =>
    sendAgreementEmail({
      to,
      subject: `وافق ${o.trainee.name} على عرض السعر | ${o.quoteNo}`,
      title: "موافقة على عرض سعر",
      paragraphs: [`${o.trainee.name} (${o.trainee.email}) وافق على عرض السعر ${o.quoteNo} مع ${o.supervisor.name}.`, held ? "الاتفاقية بانتظاركم: ارفع ملف اتفاقيته من صفحة الاتفاقيات، أو اختر «إرسال اتفاقية القالب»." : "الاتفاقية الآن بانتظار توقيعه."],
      button: { label: "فتح الاتفاقيات", url: adminLink() },
      attachments: [attach(quoteFileName(o), pdf)],
    }),
  );
}

export async function afterTraineeSigned(o: Offer, supervisorToken: string) {
  await safeMail("to supervisor", () =>
    sendAgreementEmail({
      to: o.supervisor.email,
      subject: `اتفاقية إشراف بانتظار توقيعك | ${o.trainee.name}`,
      title: `أهلًا ${o.supervisor.name}`,
      paragraphs: [`وقّع ${o.trainee.name} اتفاقية خدمة الإشراف ${o.agreementNo}، وهي الآن بانتظار توقيعك.`],
      button: { label: "راجع الاتفاقية ووقّعها", url: signLink(supervisorToken) },
    }),
  );
  await safeMail("trainee signed", () =>
    sendAgreementEmail({
      to: o.trainee.email,
      subject: `وصلنا توقيعك | ${o.agreementNo}`,
      title: "شكرًا، وصلنا توقيعك",
      paragraphs: ["أرسلنا الاتفاقية لمشرفك للتوقيع، وبعدها يصلك رابط السداد. بعد تأكيد السداد تصلك نسختك المعتمدة ورابط تفعيل حسابك."],
    }),
  );
}

export async function afterSupervisorSigned(o: Offer) {
  const to = await financeEmails();
  await safeMail("to finance", () =>
    sendAgreementEmail({
      to,
      subject: `اتفاقية بانتظار رابط السداد | ${o.trainee.name} & ${o.supervisor.name}`,
      title: "اكتملت التواقيع: أرسل رابط السداد",
      paragraphs: [
        `وقّع المتدرب والمشرف الاتفاقية ${o.agreementNo}.`,
        `أرسل للمتدرب رابط سداد القسط الأول (${totals(o.pricing).monthly.toLocaleString("en-US")} ر.س)، وبعد التأكد من السداد اضغط «تأكيد السداد» لتُعتمد الاتفاقية ويُفتح حساب المتدرب.`,
      ],
      button: { label: "فتح الاتفاقيات", url: financeLink() },
    }),
  );
  await safeMail("signed, payment next", () =>
    sendAgreementEmail({
      to: o.trainee.email,
      subject: `اكتملت التواقيع | ${o.agreementNo}`,
      title: `أهلًا ${o.trainee.name}`,
      paragraphs: ["وقّع مشرفك الاتفاقية. الخطوة الأخيرة هي السداد: سيصلك رابط السداد على بريدك، وبعد تأكيده تصلك الاتفاقية المعتمدة ورابط تفعيل حسابك."],
    }),
  );
}

export async function notifyPaymentLink(o: Offer, url: string) {
  const t = totals(o.pricing);
  await sendAgreementEmail({
    to: o.trainee.email,
    subject: `رابط السداد | ${o.agreementNo}`,
    title: `أهلًا ${o.trainee.name}`,
    paragraphs: [
      `هذا رابط سداد القسط الأول لخدمة الإشراف (${t.monthly.toLocaleString("en-US")} ر.س شاملًا الضريبة).`,
      "بعد تأكيد السداد تصلك الاتفاقية المعتمدة ورابط تفعيل حسابك في منصة الإشراف.",
    ],
    button: { label: "ادفع الآن", url },
  });
}

export async function notifyInstallmentLink(o: Offer, item: Installment, url: string) {
  await sendAgreementEmail({
    to: o.trainee.email,
    subject: `رابط سداد ${item.title} | ${o.agreementNo}`,
    title: `أهلًا ${o.trainee.name}`,
    paragraphs: [`هذا رابط سداد ${item.title} لخدمة الإشراف: ${item.amount.toLocaleString("en-US")} ر.س، تاريخ الاستحقاق ${item.dueDate}.`],
    button: { label: "ادفع الآن", url },
  });
}

/** The licence and hour targets the trainee record gets: the licence's fieldwork totals, or the monthly 5% after it. */
function serviceTerms(o: Offer, contractDay: string) {
  if (o.pricing.service === "post_license")
    return {
      license: o.pricing.license, serviceType: "post_license", ...initialTargets(o.pricing.license, "post_license"),
      postLicense: { monthlyHours: o.pricing.hours, months: o.pricing.months, agreementNo: o.agreementNo },
    };
  const rules = credentialRules(o.pricing.license, contractDay);
  return { license: rules.credential, serviceType: "fieldwork", requiredHours: rules.total, fieldworkTargetHours: rules.total, supervisionTargetHours: rules.supervisionTarget };
}

/**
 * Opens the new trainee's account once the first payment is confirmed: the trainee record with the
 * licence's hour targets, the supervisor assignment, the instalment plan and the activation email.
 * A trainee still in the joining pipeline is activated on the same record; a trainee already in
 * service is linked, not changed, and gets no email.
 */
export async function provisionTrainee(o: Offer, opts: { paidDay: string; paidCount: number; reference: string }) {
  const now = new Date().toISOString();
  const email = o.trainee.email.trim().toLowerCase();
  const schedule = installmentSchedule(o.pricing, opts.paidDay, opts.paidCount, opts.reference);
  const plan = (traineeId: string | null) => ({
    traineeId, offerId: o.id, agreementNo: o.agreementNo, currency: "ر.س",
    totalAmount: totals(o.pricing).total, paidAmount: paidTotal(schedule), installments: schedule,
    createdAt: now, syncedAt: now,
  });
  const result = { traineeId: "", planId: `offer_${o.id}`, invited: false, note: "" };

  // ABAT offers made before post-licence supervision existed: no account, the plan only.
  if (o.pricing.license === "ABAT" && o.pricing.service !== "post_license") {
    await plansCol().doc(result.planId).set(plan(null));
    result.note = "رخصة ABAT لا تُتابع ساعاتها في المنصة، فلم يُفتح حساب متدرب. خطة الأقساط محفوظة.";
    return result;
  }

  const existing = await adminDb.collection("trainees").where("email", "==", email).limit(1).get();
  const prior = existing.docs[0]?.data();
  // Still in the joining pipeline (no supervisor, not in service): open the service on the same record.
  if (prior && prior.status !== "active" && !prior.currentSupervisorId && prior.lifecycleStage !== "active_service")
    return activateOnboardingTrainee(o, existing.docs[0], opts, plan, result);
  if (!existing.empty) {
    result.traineeId = existing.docs[0].id;
    const ownPlan = await plansCol().doc(result.traineeId).get();
    if (!ownPlan.exists) result.planId = result.traineeId;
    await plansCol().doc(result.planId).set(plan(result.traineeId));
    result.note = "المتدرب مسجّل مسبقًا في المنصة: رُبطت به الاتفاقية والأقساط دون تعديل ملفه أو إرسال دعوة.";
    return result;
  }

  const contractDay = riyadhDay(o.traineeSignedAt || now);
  const ref = adminDb.collection("trainees").doc();
  const batch = adminDb.batch();
  batch.set(ref, {
    name: o.trainee.name, email, phone: o.trainee.phone, ...serviceTerms(o, contractDay),
    status: "active", lifecycleStage: "active_service", lifecycleStageChangedAt: now, onboardingStage: null,
    serviceAccessEnabled: true, assignmentStatus: "active", currentSupervisorId: o.supervisor.id,
    contractSignedAt: contractDay, fieldworkStartDate: opts.paidDay, courseworkStartDate: opts.paidDay,
    totalHours: 0, totalIndividualHours: 0, totalGroupHours: 0,
    approvedFieldworkHours: 0, approvedDirectHours: 0, approvedIndirectHours: 0, approvedSupervisionHours: 0,
    approvedIndividualSupervisionHours: 0, approvedGroupSupervisionHours: 0, fieldworkTotalsUpdatedAt: now,
    accountStatus: "prepared",
    contractTerms: { source: `اتفاقية ${o.agreementNo} الموقّعة عبر المنصة`, offerId: o.id },
    createdAt: now, updatedAt: now, createdBy: "agreement",
  });
  batch.set(adminDb.collection("assignments").doc(), {
    traineeId: ref.id, supervisorId: o.supervisor.id, startDate: opts.paidDay, notes: `اتفاقية ${o.agreementNo}`,
    createdAt: now, createdBy: "agreement", status: "active",
  });
  batch.set(adminDb.collection("traineeLifecycleTransitions").doc(), {
    traineeId: ref.id, fromStage: null, toStage: "active_service", reason: `سداد واعتماد الاتفاقية ${o.agreementNo}`,
    changedAt: now, changedMonth: now.slice(0, 7), changedBy: "agreement",
  });
  batch.set(adminDb.collection("identityKeys").doc(`email_${crypto.createHash("sha256").update(email).digest("hex")}`), {
    kind: "email", value: email, createdAt: now, traineeId: ref.id,
  });
  batch.set(plansCol().doc(ref.id), plan(ref.id));
  batch.set(adminDb.collection("activityLog").doc(), {
    type: "trainee_added", traineeId: ref.id, message: `أُضيف متدرب جديد بعد سداد الاتفاقية: ${o.trainee.name}`, createdAt: now,
  });
  await batch.commit();
  result.traineeId = ref.id;
  result.planId = ref.id;
  try {
    await inviteTrainee({ id: ref.id, name: o.trainee.name, email, currentSupervisorId: o.supervisor.id });
    result.invited = true;
  } catch (e) {
    console.error("[agreements] trainee invite:", e);
    result.note = "فُتح الحساب لكن تعذّر إرسال دعوة التفعيل؛ أرسلها من صفحة المتدرب.";
  }
  return result;
}

async function activateOnboardingTrainee(
  o: Offer, doc: FirebaseFirestore.QueryDocumentSnapshot, opts: { paidDay: string },
  plan: (traineeId: string | null) => Record<string, unknown>, result: { traineeId: string; planId: string; invited: boolean; note: string },
) {
  const now = new Date().toISOString();
  const data = doc.data();
  const contractDay = riyadhDay(o.traineeSignedAt || now);
  const batch = adminDb.batch();
  batch.update(doc.ref, {
    name: data.name || o.trainee.name, phone: data.phone || o.trainee.phone, ...serviceTerms(o, contractDay),
    status: "active", lifecycleStage: "active_service", lifecycleStageChangedAt: now, onboardingStage: null,
    serviceAccessEnabled: true, assignmentStatus: "active", currentSupervisorId: o.supervisor.id,
    contractSignedAt: contractDay, fieldworkStartDate: data.fieldworkStartDate || opts.paidDay, courseworkStartDate: data.courseworkStartDate || opts.paidDay,
    contractTerms: { source: `اتفاقية ${o.agreementNo} الموقّعة عبر المنصة`, offerId: o.id },
    ...(data.intake ? { "intake.status": "activated", "intake.offerId": o.id, "intake.updatedAt": now } : {}),
    updatedAt: now,
  });
  batch.set(adminDb.collection("assignments").doc(), {
    traineeId: doc.id, supervisorId: o.supervisor.id, startDate: opts.paidDay, notes: `اتفاقية ${o.agreementNo}`,
    createdAt: now, createdBy: "agreement", status: "active",
  });
  batch.set(adminDb.collection("traineeLifecycleTransitions").doc(), {
    traineeId: doc.id, fromStage: data.lifecycleStage || null, toStage: "active_service", reason: `سداد واعتماد الاتفاقية ${o.agreementNo}`,
    changedAt: now, changedMonth: now.slice(0, 7), changedBy: "agreement",
  });
  const ownPlan = await plansCol().doc(doc.id).get();
  result.planId = ownPlan.exists ? `offer_${o.id}` : doc.id;
  batch.set(plansCol().doc(result.planId), plan(doc.id));
  batch.set(adminDb.collection("activityLog").doc(), {
    type: "trainee_activated", traineeId: doc.id, message: `فُعّلت خدمة الإشراف بعد سداد الاتفاقية: ${o.trainee.name}`, createdAt: now,
  });
  await batch.commit();
  result.traineeId = doc.id;
  try {
    await inviteTrainee({ id: doc.id, name: data.name || o.trainee.name, email: String(data.email), currentSupervisorId: o.supervisor.id, authUid: data.authUid });
    result.invited = true;
  } catch (e) {
    console.error("[agreements] trainee invite:", e);
    result.note = "فُعّلت الخدمة لكن تعذّر إرسال دعوة التفعيل؛ أرسلها من صفحة المتدرب.";
  }
  return result;
}

export async function afterApproved(o: Offer) {
  const pdf = await renderAgreementPdf(o);
  await toDrive(o, "agreement", pdf);
  const file = attach(agreementFileName(o), pdf);
  const message = (name: string) => ({
    subject: `اتفاقية خدمة الإشراف المعتمدة | ${o.agreementNo}`,
    title: `أهلًا ${name}`,
    paragraphs: [`اعتمدت منصة سلوكيرا اتفاقية خدمة الإشراف بين ${o.trainee.name} و${o.supervisor.name}، ونرفق لك النسخة النهائية الموقّعة.`],
    attachments: [file],
  });
  await safeMail("final trainee", () => sendAgreementEmail({ to: o.trainee.email, ...message(o.trainee.name) }));
  await safeMail("final supervisor", () => sendAgreementEmail({ to: o.supervisor.email, ...message(o.supervisor.name) }));
  await safeMail("final admin", () => sendAgreementEmail({ to: ADMIN_EMAIL, ...message("فريق سلوكيرا") }));
}

/** Re-sends the trainee's link when the quote is accepted but the agreement is not signed yet. */
export async function remindTraineeToSign(o: Offer, token: string) {
  await sendAgreementEmail({
    to: o.trainee.email,
    subject: `اتفاقية الإشراف بانتظار توقيعك | ${o.agreementNo}`,
    title: `أهلًا ${o.trainee.name}`,
    paragraphs: ["اتفاقية خدمة الإشراف جاهزة وبانتظار توقيعك."],
    button: { label: "وقّع الاتفاقية", url: signLink(token) },
  });
}

/** Retries a failed Drive save for whatever stage the offer has reached. */
export async function retryDrive(o: Offer) {
  if (o.quoteAcceptedAt && !o.driveQuoteFileId) await toDrive(o, "quote", await renderQuotePdf(o));
  if (o.status === "approved" && !o.driveAgreementFileId) await toDrive(o, "agreement", await renderAgreementPdf(o));
}

export const yearInRiyadh = () => Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric" }).format(new Date()));
export const addDays = (days: number) => {
  const d = new Date(Date.now() + days * 86400000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(d);
};

/**
 * Daily: reminds whoever is holding up a quote or agreement (2 days of waiting, then every 2 days,
 * at most 3 per step). Each reminder carries a fresh link, as a manual resend does; with the last
 * one the admin is told so they can follow up personally.
 */
export async function runAgreementReminders(now = new Date()) {
  const snap = await offersCol().where("status", "in", ["quote_sent", "trainee_signing", "supervisor_signing"]).get();
  let sent = 0;
  for (const doc of snap.docs) {
    const offer = { id: doc.id, ...doc.data() } as Offer;
    if (agreementHeld(offer)) continue;
    const due = reminderDue(offer, now);
    if (!due) continue;
    const { token, hash } = newToken();
    const at = now.toISOString();
    const entry = { ...logEntry("auto_reminder", "system", due.who === "trainee" ? offer.trainee.name : offer.supervisor.name), at };
    // Claim the reminder first, so a second run cannot send it twice or overwrite a newer step.
    const claimed = await adminDb.runTransaction(async (tx) => {
      const current = (await tx.get(doc.ref)).data() as Offer | undefined;
      if (!current || current.status !== offer.status || reminderDue({ ...current, id: offer.id } as Offer, now)?.count !== due.count) return false;
      tx.update(doc.ref, { [due.who === "trainee" ? "traineeTokenHash" : "supervisorTokenHash"]: hash, log: [...(current.log || []), entry], updatedAt: at });
      return true;
    });
    if (!claimed) continue;
    const fresh = { ...offer, log: [...offer.log, entry] };
    await safeMail(`reminder ${offer.id}`, () => sendSigningReminder(fresh, token, due.who));
    if (due.last) await safeMail(`reminder admin ${offer.id}`, () => sendAgreementEmail({
      to: ADMIN_EMAIL,
      subject: `تأخر ${due.who === "trainee" ? "المتدرب" : "المشرف"} في التوقيع | ${offer.trainee.name}`,
      title: "تذكيرات بدون استجابة",
      paragraphs: [
        `أرسلنا ${REMINDER_MAX} تذكيرات ${due.who === "trainee" ? `للمتدرب ${offer.trainee.name}` : `للمشرف ${offer.supervisor.name}`} بخصوص ${offer.status === "quote_sent" ? `عرض السعر ${offer.quoteNo}` : `الاتفاقية ${offer.agreementNo}`}، ولم تكتمل الخطوة بعد.`,
        "لن تُرسل تذكيرات تلقائية أخرى لهذه الخطوة؛ يُفضّل التواصل معه مباشرة.",
      ],
      button: { label: "فتح الاتفاقيات", url: adminLink() },
    }));
    sent += 1;
  }
  return { sent };
}

async function sendSigningReminder(o: Offer, token: string, who: "trainee" | "supervisor") {
  const note = "هذا الرابط يحل محل الروابط السابقة.";
  if (who === "supervisor") {
    return sendAgreementEmail({
      to: o.supervisor.email,
      subject: `تذكير: اتفاقية إشراف بانتظار توقيعك | ${o.trainee.name}`,
      title: `أهلًا ${o.supervisor.name}`,
      paragraphs: [`وقّع ${o.trainee.name} اتفاقية خدمة الإشراف ${o.agreementNo}، وما زالت بانتظار توقيعك ليبدأ الإشراف.`, note],
      button: { label: "راجع الاتفاقية ووقّعها", url: signLink(token) },
    });
  }
  if (o.status === "quote_sent") {
    return sendAgreementEmail({
      to: o.trainee.email,
      subject: `تذكير: عرض سعر خدمة الإشراف | ${o.quoteNo}`,
      title: `أهلًا ${o.trainee.name}`,
      paragraphs: [`عرض سعر خدمة الإشراف ما زال بانتظار موافقتك، وهو صالح حتى ${o.validUntil}.`, note],
      button: { label: "اطّلع على العرض", url: signLink(token) },
    });
  }
  return sendAgreementEmail({
    to: o.trainee.email,
    subject: `تذكير: اتفاقية الإشراف بانتظار توقيعك | ${o.agreementNo}`,
    title: `أهلًا ${o.trainee.name}`,
    paragraphs: ["وافقت على عرض السعر، واتفاقية خدمة الإشراف ما زالت بانتظار توقيعك.", note],
    button: { label: "وقّع الاتفاقية", url: signLink(token) },
  });
}
