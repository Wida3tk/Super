import "server-only";

import crypto from "node:crypto";
import { adminDb } from "@/lib/firebase/admin";
import { deleteFile, readFile, saveFile } from "@/lib/drive/fileStore";
import { sendAgreementEmail } from "@/lib/email/emailService";
import { saveSupervisionPdf } from "@/lib/drive/supervisionDrive";
import { ADMIN_EMAIL, LICENSES, SERVICE_LABEL, type ServiceType, type TraineeLicense } from "@/lib/agreements/model";
import { financeEmails, financeLink, hashToken, newToken, riyadhDay, yearInRiyadh } from "@/lib/agreements/server";
import { htmlToPdf, loadAssets } from "@/lib/agreements/pdf";
import { applyDecision, CLEARANCES, clearanceNumber, type Clearance, type ClearanceData, type ClearanceLog } from "./model";
import { clearanceHtml } from "./template";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://spv.sulukera.com";
export const clearancesCol = () => adminDb.collection(CLEARANCES);
export const clearanceLink = (token: string) => `${APP_URL}/ar/clearance?t=${encodeURIComponent(token)}`;
export const clearanceFileName = (c: Clearance) => `مخالصة مالية - ${c.trainee.name} - ${c.docNo}.pdf`;
const asClearance = (d: FirebaseFirestore.DocumentSnapshot) => ({ id: d.id, ...d.data() }) as Clearance;
const attach = (name: string, pdf: Uint8Array) => ({ filename: name, content: Buffer.from(pdf).toString("base64") });
const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const safeMail = async (label: string, send: () => Promise<void>) => {
  try { await send(); } catch (e) { console.error(`[clearance] email ${label}:`, e); }
};
const entry = (e: string, by: string, who: string, meta?: { ua?: string; ip?: string }): ClearanceLog => ({
  e, at: new Date().toISOString(), by, who, ...(meta?.ua ? { ua: meta.ua } : {}), ...(meta?.ip ? { ip: meta.ip } : {}),
});

/** What the accountant starts from: the trainee's programme, supervision hours, plan total and start day. */
async function prefill(traineeId: string, t: FirebaseFirestore.DocumentData): Promise<ClearanceData> {
  const license = LICENSES[t.license as TraineeLicense]?.label || String(t.license || "");
  const service = SERVICE_LABEL[(t.serviceType as ServiceType) || "fieldwork"] || SERVICE_LABEL.fieldwork;
  const plan = (await adminDb.collection("financialPlans").doc(traineeId).get().catch(() => null))?.data();
  const hours = Number(t.approvedSupervisionHours || 0);
  const start = String(t.fieldworkStartDate || t.contractSignedAt || "").slice(0, 10) || riyadhDay(t.createdAt || undefined);
  return {
    program: [service, license].filter(Boolean).join(" · "),
    hours: hours > 0 ? `${money(hours)} ساعة إشراف` : "",
    total: Number(plan?.totalAmount) > 0 ? `${money(Number(plan!.totalAmount))} ر.س` : "",
    start,
    clearDate: riyadhDay(),
  };
}

/**
 * Opens the clearance for a trainee (one per trainee: the id is the trainee id) and tells finance.
 * Called when the trainee moves to the «المخالصة المالية» stage; does nothing if one exists.
 */
export async function startClearance(traineeId: string, by: string) {
  const ref = clearancesCol().doc(traineeId);
  const t = (await adminDb.collection("trainees").doc(traineeId).get()).data();
  if (!t) return null;
  const supervisor = t.currentSupervisorId ? (await adminDb.collection("supervisors").doc(String(t.currentSupervisorId)).get()).data() : null;
  const now = new Date().toISOString();
  const doc: Omit<Clearance, "id"> = {
    traineeId,
    trainee: { name: String(t.name || ""), email: String(t.email || "").trim().toLowerCase(), phone: String(t.phone || "") },
    supervisorName: String(supervisor?.name || ""),
    status: "finance",
    data: await prefill(traineeId, t),
    log: [],
    createdAt: now,
    createdBy: by,
    updatedAt: now,
  };
  const created = await adminDb.runTransaction(async (tx) => {
    if ((await tx.get(ref)).exists) return false;
    tx.set(ref, doc);
    return true;
  });
  if (!created) return null;
  const to = await financeEmails();
  await safeMail("to finance", () =>
    sendAgreementEmail({
      to,
      subject: `مخالصة مالية جديدة | ${doc.trainee.name}`,
      title: "متدرب في مرحلة المخالصة المالية",
      paragraphs: [
        `انتقل ${doc.trainee.name} (${doc.trainee.email}) إلى مرحلة المخالصة المالية.`,
        "راجع وضعه المالي واختر: لا يوجد مبلغ، أو يوجد مبلغ ثم تم السداد، أو لا يحتاج مخالصة. عند الإصدار تصله المخالصة للتوقيع.",
      ],
      button: { label: "فتح المخالصات", url: financeLink() },
    }),
  );
  return { id: traineeId, ...doc } as Clearance;
}

/** Trainees already in the clearance stage before this existed get theirs on the next load. */
export async function syncStageClearances() {
  const [stage, existing] = await Promise.all([
    adminDb.collection("trainees").where("lifecycleStage", "==", "financial_clearance").select().get(),
    clearancesCol().select().get(),
  ]);
  const have = new Set(existing.docs.map((d) => d.id));
  for (const d of stage.docs) if (!have.has(d.id)) await startClearance(d.id, "system").catch((e) => console.error("[clearance] sync", d.id, e));
}

async function sendForSigning(c: Clearance, token: string, reminder: boolean) {
  await sendAgreementEmail({
    to: c.trainee.email,
    subject: `${reminder ? "تذكير: " : ""}المخالصة المالية ${reminder ? "بانتظار توقيعك" : "جاهزة للتوقيع"} | ${c.docNo}`,
    title: `أهلًا ${c.trainee.name}`,
    paragraphs: reminder
      ? [`المخالصة المالية لـ«${c.data.program}» ما زالت بانتظار توقيعك.`]
      : [`أعددنا لك المخالصة المالية الخاصة بـ«${c.data.program}».`, "يُرجى مراجعتها وتوقيعها إلكترونيًا لاستكمال إجراءات إنهاء الإشراف. تصلك نسخة موقّعة على بريدك بعد التوقيع."],
    button: { label: "مراجعة المخالصة وتوقيعها", url: clearanceLink(token) },
  });
}

/** The accountant's decision. Issuing creates the document number and emails the trainee a signing link. */
export async function decideClearance(id: string, outcome: unknown, input: Partial<ClearanceData>, actor: { email: string; name: string }) {
  const ref = clearancesCol().doc(id);
  let token = "";
  const result = await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { error: "غير موجودة." };
    const c = asClearance(snap);
    const r = applyDecision(c, outcome, input);
    if (!r.ok) return { error: r.error };
    const now = new Date().toISOString();
    const patch: Partial<Clearance> = { status: r.status, data: r.data, outcome: outcome as Clearance["outcome"], updatedAt: now };
    if (r.send) {
      const t = newToken();
      token = t.token;
      patch.tokenHash = t.hash;
      patch.docNo = c.docNo || clearanceNumber(yearInRiyadh(), crypto.randomBytes(6).toString("hex"));
      patch.log = [...c.log, entry("created", actor.email, actor.name), entry("sent", c.trainee.email, c.trainee.name)];
    }
    tx.update(ref, patch);
    return { clearance: { ...c, ...patch } as Clearance };
  });
  if (!result.clearance) return { error: result.error || "تعذّر الحفظ." };
  let emailFailed = false;
  if (token) await sendForSigning(result.clearance, token, false).catch((e) => { console.error("[clearance] send", e); emailFailed = true; });
  return { clearance: result.clearance, emailFailed };
}

/** A new signing link (the old one stops working). */
export async function resendClearance(id: string) {
  const ref = clearancesCol().doc(id);
  const c = asClearance(await ref.get());
  if (c.status !== "signing") return { error: "المخالصة ليست بانتظار التوقيع." };
  const { token, hash } = newToken();
  const log = [...c.log, entry("resent", c.trainee.email, c.trainee.name)];
  await ref.update({ tokenHash: hash, log, updatedAt: new Date().toISOString() });
  let emailFailed = false;
  await sendForSigning({ ...c, log }, token, true).catch((e) => { console.error("[clearance] resend", e); emailFailed = true; });
  return { clearance: { ...c, log }, emailFailed };
}

export async function clearanceByToken(token: string) {
  if (!token || token.length < 20 || token.length > 100) return null;
  const snap = await clearancesCol().where("tokenHash", "==", hashToken(token)).limit(1).get();
  return snap.docs[0] ? asClearance(snap.docs[0]) : null;
}

/** Logs the trainee's first look at the document. */
export async function markViewed(c: Clearance, meta: { ua?: string; ip?: string }) {
  if (c.status !== "signing" || c.log.some((l) => l.e === "viewed")) return;
  await clearancesCol().doc(c.id).update({ log: [...c.log, entry("viewed", c.trainee.email, c.trainee.name, meta)] });
}

export const renderClearancePdf = (c: Clearance) => htmlToPdf(clearanceHtml(c, loadAssets()));

/** Signs: renders the signed PDF first (nothing is saved if that fails), stores it, then sends copies. */
export async function signClearance(token: string, signature: string, meta: { ua?: string; ip?: string }) {
  const c = await clearanceByToken(token);
  if (!c) return { error: "NOT_FOUND" as const };
  if (c.status !== "signing") return { error: "WRONG_STEP" as const };
  const signedAt = new Date().toISOString();
  const signed: Clearance = { ...c, status: "signed", signature, signedAt, log: [...c.log, entry("signed", c.trainee.email, c.trainee.name, meta)] };
  const pdf = await renderClearancePdf(signed);
  // Unique per attempt: a second click must not touch the file the first one signed.
  const path = `clearances/${c.id}/${c.docNo}-${crypto.randomUUID()}.pdf`;
  await saveFile(path, pdf, { contentType: "application/pdf", meta: { clearanceId: c.id } });
  const sha = crypto.createHash("sha256").update(pdf).digest("hex");
  const ok = await adminDb.runTransaction(async (tx) => {
    const now = asClearance(await tx.get(clearancesCol().doc(c.id)));
    if (now.status !== "signing" || now.tokenHash !== c.tokenHash) return false;
    tx.update(clearancesCol().doc(c.id), { status: "signed", signature, signedAt, log: signed.log, pdfPath: path, pdfSha256: sha, updatedAt: signedAt });
    return true;
  });
  if (!ok) {
    await deleteFile(path).catch((e) => console.error("[clearance] unused file", e));
    return { error: "WRONG_STEP" as const };
  }

  try {
    const file = await saveSupervisionPdf({ folder: "المخالصات المالية", fileName: clearanceFileName(signed), pdf, appProperties: { sulukeraType: "clearance", clearanceId: c.id } });
    await clearancesCol().doc(c.id).update({ driveFileId: file.id, driveError: null });
  } catch (e) {
    console.error("[clearance] drive", e);
    await clearancesCol().doc(c.id).update({ driveError: String((e as Error)?.message || e).slice(0, 300) });
  }
  const name = clearanceFileName(signed);
  await safeMail("signed copy", () =>
    sendAgreementEmail({
      to: c.trainee.email,
      subject: `نسخة من مخالصتك المالية الموقّعة | ${c.docNo}`,
      title: "تم توقيع المخالصة",
      paragraphs: [`شكرًا لك ${c.trainee.name}، تم توقيع المخالصة المالية لـ«${c.data.program}»، ونرفق لك نسخة منها.`],
      attachments: [attach(name, pdf)],
    }),
  );
  const to = [...new Set([...(await financeEmails()), ADMIN_EMAIL])];
  await safeMail("signed finance", () =>
    sendAgreementEmail({
      to,
      subject: `تم توقيع مخالصة | ${c.trainee.name} | ${c.docNo}`,
      title: "تم توقيع مخالصة مالية",
      paragraphs: [`وقّع ${c.trainee.name} (${c.trainee.email}) المخالصة المالية ${c.docNo}.`, "الخطوة التالية: اعتماد الإدارة لإنهاء الإشراف وإصدار شهادة الإشراف."],
      button: { label: "فتح المخالصات", url: financeLink() },
      attachments: [attach(name, pdf)],
    }),
  );
  return { clearance: signed };
}

export async function readClearancePdf(c: Clearance) {
  if (!c.pdfPath) return null;
  const stored = await readFile(c.pdfPath);
  if (!stored) return null;
  if (c.pdfSha256 && crypto.createHash("sha256").update(stored.bytes).digest("hex") !== c.pdfSha256) throw new Error("clearance file changed in storage");
  return stored.bytes;
}
