export const runtime = "nodejs";
export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/serverAuth";
import { adminDb } from "@/lib/firebase/admin";
import {
  LICENSES, pricingErrors, QUOTE_VALID_DAYS, SUPERVISOR_CATALOG, supervisorHourlyRate, validEmail,
  type Offer, type Pricing, type SupervisorTier, type TraineeLicense,
} from "@/lib/agreements/model";
import {
  addDays, afterApproved, afterSupervisorSigned, afterTraineeSigned, clientMeta, fingerprint, logEntry,
  newToken, notifyQuoteSent, numbersFor, nextSequence, offersCol, remindTraineeToSign, retryDrive, yearInRiyadh,
} from "@/lib/agreements/server";

const clean = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
const num = (v: unknown) => Number(v);

/** The list without signatures or token hashes. */
function summary(o: Offer) {
  const { quoteSignature, traineeSignature, supervisorSignature, traineeTokenHash, supervisorTokenHash, ...rest } = o;
  void quoteSignature; void traineeSignature; void supervisorSignature; void traineeTokenHash; void supervisorTokenHash;
  return rest;
}

export async function GET() {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const [offers, supervisors] = await Promise.all([
    offersCol().get(),
    adminDb.collection("supervisors").select("name", "email", "isActive", "isDemo", "accountType", "credential", "credentialType", "credentialNumber").get(),
  ]);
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
  return NextResponse.json({ offers: list, supervisors: options, licenses: LICENSES });
}

export async function POST(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const actor = admin.email || ADMIN_LABEL;
  const meta = clientMeta(req.headers);
  const now = new Date().toISOString();

  if (body.action === "create") {
    const license = clean(body.license, 10) as TraineeLicense;
    const trainee = { name: clean(body.traineeName, 120), email: clean(body.traineeEmail, 200).toLowerCase(), phone: clean(body.traineePhone, 30), nationalId: "" };
    if (!trainee.name || !validEmail(trainee.email) || !trainee.phone || !LICENSES[license])
      return NextResponse.json({ error: "INVALID_TRAINEE", message: "أكمل اسم المتدرب وبريده وجواله والرخصة." }, { status: 400 });
    const supSnap = await adminDb.collection("supervisors").doc(clean(body.supervisorId, 100)).get();
    const sup = supSnap.data();
    if (!supSnap.exists || !sup?.email) return NextResponse.json({ error: "INVALID_SUPERVISOR", message: "اختر المشرف." }, { status: 400 });
    const tier: SupervisorTier = body.tier === "expert" ? "expert" : "beginner";
    const supervisor = {
      id: supSnap.id, name: clean(sup.name, 120), email: clean(sup.email, 200).toLowerCase(),
      credential: clean(body.credential, 20) || clean(sup.credential, 20), licenseNo: clean(body.licenseNo, 40), tier,
    };
    if (!supervisor.credential) return NextResponse.json({ error: "INVALID_SUPERVISOR", message: "أدخل رخصة المشرف." }, { status: 400 });
    const pricing: Pricing = { license, hours: num(body.hours), months: num(body.months), clientRate: num(body.clientRate), discount: num(body.discount || 0) };
    const errors = pricingErrors(pricing);
    if (errors.length) return NextResponse.json({ error: "INVALID_PRICING", message: errors.join("، ") }, { status: 400 });
    const year = yearInRiyadh();
    const { quoteNo, agreementNo } = numbersFor(year, await nextSequence(year));
    const { token, hash } = newToken();
    const ref = offersCol().doc();
    const offer: Offer = {
      id: ref.id, status: "quote_sent", quoteNo, agreementNo, createdAt: now, updatedAt: now, createdBy: admin.uid,
      validUntil: addDays(QUOTE_VALID_DAYS), trainee, supervisor, pricing, traineeTokenHash: hash, supervisorTokenHash: "",
      log: [logEntry("created", actor, "الإدارة", meta)],
    };
    const { id: _id, ...data } = offer;
    void _id;
    await ref.set(data);
    try {
      await notifyQuoteSent(offer, token);
    } catch (e) {
      console.error("[agreements] quote email:", e);
      return NextResponse.json({ success: true, id: ref.id, warning: "انحفظ العرض لكن تعذّر إرسال الإيميل. استخدم «إعادة الإرسال»." });
    }
    return NextResponse.json({ success: true, id: ref.id });
  }

  const ref = offersCol().doc(clean(body.id, 100));
  const snap = await ref.get();
  if (!snap.exists) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const offer = { id: snap.id, ...snap.data() } as Offer;

  if (body.action === "cancel") {
    if (offer.status === "approved" || offer.status === "cancelled") return NextResponse.json({ error: "LOCKED", message: "لا يمكن إلغاؤه." }, { status: 409 });
    await ref.update({ status: "cancelled", cancelledAt: now, cancelReason: clean(body.reason, 300), traineeTokenHash: "", supervisorTokenHash: "", updatedAt: now, log: [...offer.log, logEntry("cancelled", actor, "الإدارة", meta)] });
    return NextResponse.json({ success: true });
  }

  // A fresh link for whoever is next; the old link stops working.
  if (body.action === "resend") {
    const { token, hash } = newToken();
    const fresh = { ...offer, log: [...offer.log, logEntry("resent", actor, "الإدارة", meta)], updatedAt: now };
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
    } else return NextResponse.json({ error: "LOCKED", message: "لا يوجد ما يُرسل." }, { status: 409 });
    return NextResponse.json({ success: true });
  }

  if (body.action === "approve") {
    const result = await adminDb.runTransaction(async (tx) => {
      const current = (await tx.get(ref)).data() as Offer;
      if (current.status !== "admin_review") return null;
      const approved: Offer = { ...current, id: offer.id, status: "approved", approvedAt: now, approvedBy: actor, updatedAt: now, log: [...current.log, logEntry("approved", actor, "الإدارة", meta)] };
      approved.fingerprint = fingerprint(approved);
      tx.update(ref, { status: approved.status, approvedAt: now, approvedBy: actor, updatedAt: now, log: approved.log, fingerprint: approved.fingerprint });
      return approved;
    });
    if (!result) return NextResponse.json({ error: "WRONG_STATUS", message: "الاتفاقية ليست بانتظار الاعتماد." }, { status: 409 });
    await afterApproved(result);
    return NextResponse.json({ success: true });
  }

  if (body.action === "retry_drive") {
    await retryDrive(offer);
    const after = (await ref.get()).data() as Offer;
    return NextResponse.json({ success: !after.driveError, message: after.driveError || "" });
  }

  return NextResponse.json({ error: "UNKNOWN_ACTION" }, { status: 400 });
}

const ADMIN_LABEL = "الإدارة";
