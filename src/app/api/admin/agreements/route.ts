export const runtime = "nodejs";
export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { requireFinance } from "@/lib/auth/serverAuth";
import { adminDb } from "@/lib/firebase/admin";
import {
  agreementEditable, agreementHeld,
  LICENSES, paidTotal, pricingErrors, type ServiceType, QUOTE_VALID_DAYS, SUPERVISOR_CATALOG, supervisorHourlyRate, validEmail, validPaymentLink,
  type Installment, type Offer, type OfferRevision, type Pricing, type SupervisorTier, type TraineeLicense,
} from "@/lib/agreements/model";
import {
  addDays, afterApproved, deleteAgreementFile, afterSupervisorSigned, afterTraineeSigned, clientMeta, fingerprint, logEntry,
  newToken, notifyInstallmentLink, notifyPaymentLink, notifyQuoteSent, numbersFor, nextSequence, offersCol, plansCol,
  provisionTrainee, remindTraineeToSign, retryDrive, riyadhDay, yearInRiyadh,
} from "@/lib/agreements/server";
import { quoteHtml } from "@/lib/agreements/templates";
import { QUOTE_REQUESTS } from "@/lib/onboarding/intake";
import { linkQuoteRequest } from "@/lib/onboarding/intakeServer";
import { loadAssets } from "@/lib/agreements/pdf";

const clean = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
const num = (v: unknown) => Number(v);

/** The list without signatures or token hashes. */
function summary(o: Offer) {
  const { quoteSignature, traineeSignature, supervisorSignature, traineeTokenHash, supervisorTokenHash, ...rest } = o;
  void quoteSignature; void traineeSignature; void supervisorSignature; void traineeTokenHash; void supervisorTokenHash;
  return rest;
}

export async function GET() {
  const finance = await requireFinance();
  if (!finance) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const [offers, supervisors, requests] = await Promise.all([
    offersCol().get(),
    adminDb.collection("supervisors").select("name", "email", "isActive", "isDemo", "accountType", "credential", "credentialType", "credentialNumber").get(),
    adminDb.collection(QUOTE_REQUESTS).where("status", "==", "pending").limit(100).get(),
  ]);
  const quoteRequests = requests.docs.map((d) => {
    const r = d.data();
    return { id: d.id, name: String(r.name || ""), email: String(r.email || ""), phone: String(r.phone || ""), license: String(r.license || ""), service: r.service === "post_license" ? "post_license" : "fieldwork",
      supervisorId: String(r.supervisorId || ""), supervisorName: String(r.supervisorName || ""), orderRef: String(r.orderRef || ""),
      createdByName: String(r.createdByName || ""), createdAt: String(r.createdAt || "") };
  }).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const options = supervisors.docs
    .map((d) => ({ id: d.id, ...d.data() }) as Record<string, any>)
    .filter((s) => s.isActive !== false && !s.isDemo && s.accountType !== "admin" && s.email)
    .map((s) => {
      const known = SUPERVISOR_CATALOG[String(s.email).trim().toLowerCase()];
      const credential = known?.credential || clean(s.credential || s.credentialType, 20);
      const tier: SupervisorTier = known?.tier || "beginner";
      return {
        id: s.id, name: clean(s.name, 120), email: clean(s.email, 200).toLowerCase(), credential,
        licenseNo: known?.licenseNo || clean(s.credentialNumber, 40), tier, inCatalog: !!known,
        rate: supervisorHourlyRate(credential, tier),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));
  const list = offers.docs
    .map((d) => summary({ id: d.id, ...d.data() } as Offer))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const planIds = [...new Set(list.map((o) => o.planId).filter(Boolean) as string[])];
  const planDocs = planIds.length ? await adminDb.getAll(...planIds.map((id) => plansCol().doc(id))) : [];
  const plans = Object.fromEntries(planDocs.filter((d) => d.exists).map((d) => [d.id, d.data()]));
  return NextResponse.json({ offers: list, supervisors: options, licenses: LICENSES, plans, quoteRequests, isAdmin: finance.isAdmin, today: riyadhDay() });
}

export async function POST(req: NextRequest) {
  const finance = await requireFinance();
  if (!finance) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const admin = finance.user;
  const body = await req.json().catch(() => ({}));
  const actor = admin.email || ADMIN_LABEL;
  const meta = clientMeta(req.headers);
  const now = new Date().toISOString();

  // Same checks and the same document as «create», shown to the accountant before anything is saved or sent.
  if (body.action === "preview" || body.action === "create") {
    const draft = await draftFromForm(body);
    if ("message" in draft) return NextResponse.json({ error: draft.error, message: draft.message }, { status: 400 });
    const { trainee, supervisor, pricing } = draft;
    if (body.action === "preview") {
      const preview: Offer = {
        id: "preview", status: "quote_sent", quoteNo: "مسودة", agreementNo: "مسودة", createdAt: now, updatedAt: now, createdBy: admin.uid,
        validUntil: addDays(QUOTE_VALID_DAYS), trainee, supervisor, pricing, traineeTokenHash: "", supervisorTokenHash: "", log: [],
      };
      return NextResponse.json({ success: true, html: quoteHtml(preview, loadAssets()) });
    }
    const year = yearInRiyadh();
    const { quoteNo, agreementNo } = numbersFor(year, await nextSequence(year));
    const { token, hash } = newToken();
    const ref = offersCol().doc();
    const offer: Offer = {
      id: ref.id, status: "quote_sent", quoteNo, agreementNo, createdAt: now, updatedAt: now, createdBy: admin.uid,
      validUntil: addDays(QUOTE_VALID_DAYS), trainee, supervisor, pricing, traineeTokenHash: hash, supervisorTokenHash: "",
      log: [logEntry("created", actor, finance.name, meta)],
    };
    const { id: _id, ...data } = offer;
    void _id;
    await ref.set(data);
    const requestId = clean(body.quoteRequestId, 100);
    if (requestId && !requestId.includes("/"))
      await linkQuoteRequest(requestId, ref.id, actor).catch((e) => console.error("[agreements] quote request link:", e));
    try {
      await notifyQuoteSent(offer, token);
    } catch (e) {
      console.error("[agreements] quote email:", e);
      return NextResponse.json({ success: true, id: ref.id, warning: "انحفظ العرض لكن تعذّر إرسال الإيميل. استخدم «إعادة الإرسال»." });
    }
    return NextResponse.json({ success: true, id: ref.id });
  }

  // A request that will not be quoted (duplicate, or handled outside the platform).
  if (body.action === "close_request") {
    const requestRef = adminDb.collection(QUOTE_REQUESTS).doc(clean(body.id, 100) || "-");
    const request = await requestRef.get();
    if (!request.exists || request.data()?.status !== "pending") return NextResponse.json({ error: "NOT_FOUND", message: "الطلب غير موجود أو أُغلق." }, { status: 404 });
    await requestRef.update({ status: "cancelled", closedBy: actor, closedReason: clean(body.reason, 300), updatedAt: now });
    return NextResponse.json({ success: true, message: "أُغلق الطلب." });
  }

  const ref = offersCol().doc(clean(body.id, 100));
  const snap = await ref.get();
  if (!snap.exists) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const offer = { id: snap.id, ...snap.data() } as Offer;

  if (body.action === "cancel") {
    if (offer.status === "approved" || offer.status === "cancelled") return NextResponse.json({ error: "LOCKED", message: "لا يمكن إلغاؤه." }, { status: 409 });
    await ref.update({ status: "cancelled", cancelledAt: now, cancelReason: clean(body.reason, 300), traineeTokenHash: "", supervisorTokenHash: "", updatedAt: now, log: [...offer.log, logEntry("cancelled", actor, finance.name, meta)] });
    return NextResponse.json({ success: true });
  }

  // Finance changes the terms before the trainee signs: same quote number, a fresh link, and the trainee accepts again.
  if (body.action === "edit") {
    if (!agreementEditable(offer)) return NextResponse.json({ error: "LOCKED", message: "وقّع المتدرب الاتفاقية؛ لا يُعدّل العرض بعد التوقيع. ألغِه وأصدر عرضًا جديدًا." }, { status: 409 });
    const draft = await draftFromForm(body);
    if ("message" in draft) return NextResponse.json({ error: draft.error, message: draft.message }, { status: 400 });
    const { token, hash } = newToken();
    const validUntil = addDays(QUOTE_VALID_DAYS);
    const result = await adminDb.runTransaction(async (tx) => {
      const current = { id: offer.id, ...(await tx.get(ref)).data() } as Offer;
      if (!agreementEditable(current)) return null;
      const revision: OfferRevision = { at: now, by: actor, status: current.status, pricing: current.pricing, supervisor: current.supervisor, trainee: current.trainee, quoteAcceptedAt: current.quoteAcceptedAt || null };
      const log = [...current.log, logEntry("edited", actor, finance.name, meta)];
      const trainee = { ...draft.trainee, nationalId: current.trainee?.nationalId || "" };
      tx.update(ref, {
        status: "quote_sent", trainee, supervisor: draft.supervisor, pricing: draft.pricing, validUntil,
        traineeTokenHash: hash, quoteAcceptedAt: null, quoteSignature: null, agreementFile: null, agreementSentAt: null,
        revisions: [...(current.revisions || []), revision], log, updatedAt: now,
      });
      return { updated: { ...current, status: "quote_sent", trainee, supervisor: draft.supervisor, pricing: draft.pricing, validUntil, log, updatedAt: now } as Offer, file: current.agreementFile };
    });
    if (!result) return NextResponse.json({ error: "LOCKED", message: "تغيّرت حالة العرض؛ حدّث الصفحة." }, { status: 409 });
    // The uploaded agreement was for the old terms.
    if (result.file) await deleteAgreementFile(result.file).catch((e) => console.error("[agreements] old file:", e));
    try {
      await notifyQuoteSent(result.updated, token);
    } catch (e) {
      console.error("[agreements] edited quote email:", e);
      return NextResponse.json({ success: true, warning: "انحفظ التعديل لكن تعذّر إرسال الإيميل. استخدم «إعادة الإرسال»." });
    }
    return NextResponse.json({ success: true, message: `عُدّل العرض ${offer.quoteNo} وأُرسل إلى ${draft.trainee.email}.` });
  }

  // Finance chose the built-in template for a held agreement: it goes to the trainee for signing now.
  if (body.action === "send_template") {
    if (!agreementHeld(offer)) return NextResponse.json({ error: "NOT_HELD", message: "الاتفاقية ليست بانتظار الإرسال." }, { status: 409 });
    if (offer.agreementFile) return NextResponse.json({ error: "HAS_FILE", message: "للعرض ملف اتفاقية مرفوع؛ احذفه أولًا لاستخدام القالب." }, { status: 409 });
    const { token, hash } = newToken();
    const log = [...offer.log, logEntry("agreement_sent", actor, finance.name, meta)];
    const sent = await adminDb.runTransaction(async (tx) => {
      const current = { id: offer.id, ...(await tx.get(ref)).data() } as Offer;
      if (!agreementHeld(current) || current.agreementFile) return false;
      tx.update(ref, { agreementSentAt: now, traineeTokenHash: hash, log, updatedAt: now });
      return true;
    });
    if (!sent) return NextResponse.json({ error: "NOT_HELD", message: "تغيّرت حالة العرض؛ حدّث الصفحة." }, { status: 409 });
    await remindTraineeToSign({ ...offer, agreementSentAt: now, log }, token);
    return NextResponse.json({ success: true, message: "أُرسلت اتفاقية القالب للمتدرب للتوقيع." });
  }

  // A fresh link for whoever is next; the old link stops working.
  if (body.action === "resend") {
    if (agreementHeld(offer)) return NextResponse.json({ error: "HELD", message: "الاتفاقية لم تُرسل بعد: ارفع ملفها أو اختر «إرسال اتفاقية القالب»." }, { status: 409 });
    const { token, hash } = newToken();
    const fresh = { ...offer, log: [...offer.log, logEntry("resent", actor, finance.name, meta)], updatedAt: now };
    if (offer.status === "quote_sent" || offer.status === "trainee_signing") {
      const validUntil = offer.status === "quote_sent" ? addDays(QUOTE_VALID_DAYS) : offer.validUntil;
      await ref.update({ traineeTokenHash: hash, validUntil, log: fresh.log, updatedAt: now });
      if (offer.status === "quote_sent") await notifyQuoteSent({ ...fresh, validUntil }, token);
      else await remindTraineeToSign(fresh, token);
    } else if (offer.status === "supervisor_signing") {
      await ref.update({ supervisorTokenHash: hash, log: fresh.log, updatedAt: now });
      await afterTraineeSigned(fresh, token);
    } else if (offer.status === "admin_review") {
      await afterSupervisorSigned(fresh);
    } else if (offer.status === "payment_pending") {
      if (!offer.paymentLink) return NextResponse.json({ error: "NO_LINK", message: "أضف رابط السداد أولًا." }, { status: 409 });
      await ref.update({ log: fresh.log, updatedAt: now });
      await notifyPaymentLink(fresh, offer.paymentLink);
    } else return NextResponse.json({ error: "LOCKED", message: "لا يوجد ما يُرسل." }, { status: 409 });
    return NextResponse.json({ success: true });
  }

  if (body.action === "approve") {
    const result = await adminDb.runTransaction(async (tx) => {
      const current = (await tx.get(ref)).data() as Offer;
      if (current.status !== "admin_review") return null;
      const approved: Offer = { ...current, id: offer.id, status: "approved", approvedAt: now, approvedBy: actor, updatedAt: now, log: [...current.log, logEntry("approved", actor, finance.name, meta)] };
      approved.fingerprint = fingerprint(approved);
      tx.update(ref, { status: approved.status, approvedAt: now, approvedBy: actor, updatedAt: now, log: approved.log, fingerprint: approved.fingerprint });
      return approved;
    });
    if (!result) return NextResponse.json({ error: "WRONG_STATUS", message: "الاتفاقية ليست بانتظار الاعتماد." }, { status: 409 });
    await afterApproved(result);
    return NextResponse.json({ success: true });
  }

  if (body.action === "payment_link") {
    const url = clean(body.url, 1000);
    if (offer.status !== "payment_pending") return NextResponse.json({ error: "WRONG_STATUS", message: "الاتفاقية ليست بانتظار السداد." }, { status: 409 });
    if (!validPaymentLink(url)) return NextResponse.json({ error: "INVALID_LINK", message: "أدخل رابط سداد صحيحًا يبدأ بـ https://" }, { status: 400 });
    const log = [...offer.log, logEntry("payment_link_sent", actor, finance.name, meta)];
    await ref.update({ paymentLink: url, paymentLinkSentAt: now, updatedAt: now, log });
    try {
      await notifyPaymentLink({ ...offer, paymentLink: url }, url);
    } catch (e) {
      console.error("[agreements] payment link email:", e);
      return NextResponse.json({ success: true, warning: "انحفظ الرابط ويظهر للمتدرب في صفحة الاتفاقية، لكن تعذّر إرسال الإيميل." });
    }
    return NextResponse.json({ success: true });
  }

  // The first payment is in: stamp the agreement, open the trainee's account and start the plan.
  if (body.action === "confirm_payment") {
    const paidDay = clean(body.paidAt, 10);
    const paidCount = Math.floor(num(body.paidCount || 1));
    const reference = clean(body.reference, 120);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paidDay) || paidDay > riyadhDay())
      return NextResponse.json({ error: "INVALID_DATE", message: "تاريخ السداد غير صحيح." }, { status: 400 });
    if (!(paidCount >= 1 && paidCount <= offer.pricing.months))
      return NextResponse.json({ error: "INVALID_COUNT", message: `عدد الأقساط المدفوعة بين 1 و${offer.pricing.months}.` }, { status: 400 });
    const result = await adminDb.runTransaction(async (tx) => {
      const current = (await tx.get(ref)).data() as Offer;
      if (current.status !== "payment_pending") return null;
      const log = [...current.log, logEntry("payment_confirmed", actor, finance.name, meta), logEntry("approved", actor, finance.name, meta)];
      const approved: Offer = { ...current, id: offer.id, status: "approved", approvedAt: now, approvedBy: actor, paidAt: paidDay, paidInstallments: paidCount, paymentReference: reference, updatedAt: now, log };
      approved.fingerprint = fingerprint(approved);
      tx.update(ref, { status: "approved", approvedAt: now, approvedBy: actor, paidAt: paidDay, paidInstallments: paidCount, paymentReference: reference, updatedAt: now, log, fingerprint: approved.fingerprint });
      return approved;
    });
    if (!result) return NextResponse.json({ error: "WRONG_STATUS", message: "الاتفاقية ليست بانتظار السداد." }, { status: 409 });
    let opened: Awaited<ReturnType<typeof provisionTrainee>>;
    try {
      opened = await provisionTrainee(result, { paidDay, paidCount, reference });
    } catch (e) {
      console.error("[agreements] provision:", e);
      await ref.update({ provisionNote: "تعذّر فتح حساب المتدرب تلقائيًا؛ أضفه يدويًا." });
      await afterApproved(result);
      return NextResponse.json({ success: true, warning: "اعتُمدت الاتفاقية، لكن تعذّر فتح حساب المتدرب تلقائيًا. أضفه يدويًا." });
    }
    await ref.update({ traineeId: opened.traineeId || null, planId: opened.planId, provisionNote: opened.note || null });
    await afterApproved(result);
    const done = opened.invited ? "اعتُمدت الاتفاقية، وفُتح حساب المتدرب ووصلته دعوة التفعيل." : `اعتُمدت الاتفاقية. ${opened.note}`;
    return NextResponse.json({ success: true, message: done, warning: opened.invited ? "" : opened.note });
  }

  // Instalments after the first: mark paid (or undo) and send a payment link.
  if (body.action === "installment_paid" || body.action === "installment_unpaid" || body.action === "installment_link") {
    if (!offer.planId) return NextResponse.json({ error: "NO_PLAN", message: "لا توجد خطة أقساط لهذه الاتفاقية." }, { status: 404 });
    const planRef = plansCol().doc(offer.planId);
    const plan = (await planRef.get()).data();
    const items = (plan?.installments || []) as Installment[];
    const index = items.findIndex((x) => x.id === clean(body.installmentId, 20));
    if (!plan || index < 0) return NextResponse.json({ error: "NOT_FOUND", message: "القسط غير موجود." }, { status: 404 });
    const item = { ...items[index] };
    if (body.action === "installment_link") {
      const url = clean(body.url, 1000);
      if (!validPaymentLink(url)) return NextResponse.json({ error: "INVALID_LINK", message: "أدخل رابط سداد صحيحًا يبدأ بـ https://" }, { status: 400 });
      if (item.status === "paid") return NextResponse.json({ error: "PAID", message: "هذا القسط مدفوع." }, { status: 409 });
      item.paymentLink = url;
      item.paymentLinkSentAt = now;
    } else if (body.action === "installment_paid") {
      const paidDay = clean(body.paidAt, 10) || riyadhDay();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(paidDay) || paidDay > riyadhDay()) return NextResponse.json({ error: "INVALID_DATE", message: "تاريخ السداد غير صحيح." }, { status: 400 });
      item.status = "paid";
      item.paidAt = paidDay;
      const reference = clean(body.reference, 120);
      if (reference) item.reference = reference;
    } else {
      item.status = "due";
      delete item.paidAt;
      delete item.reference;
    }
    const next = items.map((x, i) => (i === index ? item : x));
    await planRef.update({ installments: next, paidAmount: paidTotal(next), syncedAt: now, updatedBy: actor });
    if (body.action === "installment_link") {
      try {
        await notifyInstallmentLink(offer, item, item.paymentLink!);
      } catch (e) {
        console.error("[agreements] installment link email:", e);
        return NextResponse.json({ success: true, warning: "انحفظ الرابط ويظهر للمتدرب في حسابه، لكن تعذّر إرسال الإيميل." });
      }
    }
    return NextResponse.json({ success: true });
  }

  if (body.action === "retry_drive") {
    await retryDrive(offer);
    const after = (await ref.get()).data() as Offer;
    return NextResponse.json({ success: !after.driveError, message: after.driveError || "" });
  }

  return NextResponse.json({ error: "UNKNOWN_ACTION" }, { status: 400 });
}

type Draft = { trainee: Offer["trainee"]; supervisor: Offer["supervisor"]; pricing: Pricing } | { error: string; message: string };

/** Validates the new-quote form: the trainee, the supervisor and the (editable) pricing. */
async function draftFromForm(body: Record<string, unknown>): Promise<Draft> {
  const license = clean(body.license, 10) as TraineeLicense;
  const trainee = { name: clean(body.traineeName, 120), email: clean(body.traineeEmail, 200).toLowerCase(), phone: clean(body.traineePhone, 30), nationalId: "" };
  if (!trainee.name || !validEmail(trainee.email) || !trainee.phone || !LICENSES[license])
    return { error: "INVALID_TRAINEE", message: "أكمل اسم المتدرب وبريده وجواله والرخصة." };
  const supSnap = await adminDb.collection("supervisors").doc(clean(body.supervisorId, 100) || "-").get();
  const sup = supSnap.data();
  if (!supSnap.exists || !sup?.email) return { error: "INVALID_SUPERVISOR", message: "اختر المشرف." };
  const tier: SupervisorTier = body.tier === "expert" ? "expert" : "beginner";
  const supervisor = {
    id: supSnap.id, name: clean(sup.name, 120), email: clean(sup.email, 200).toLowerCase(),
    credential: clean(body.credential, 20) || clean(sup.credential, 20), licenseNo: clean(body.licenseNo, 40), tier,
  };
  if (!supervisor.credential) return { error: "INVALID_SUPERVISOR", message: "أدخل رخصة المشرف." };
  // ABAT is post-licence only; the other licences say which service the quote is for.
  const service: ServiceType = license === "ABAT" || body.service === "post_license" ? "post_license" : "fieldwork";
  const pricing: Pricing = { license, service, hours: num(body.hours), months: num(body.months), clientRate: num(body.clientRate), discount: num(body.discount || 0) };
  const errors = pricingErrors(pricing);
  if (errors.length) return { error: "INVALID_PRICING", message: errors.join("، ") };
  return { trainee, supervisor, pricing };
}

const ADMIN_LABEL = "الإدارة";
