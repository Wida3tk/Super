import { randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { requireAdmin } from "@/lib/auth/serverAuth";
import { ACCOUNTANT_ROLE, ACCOUNTANTS } from "@/lib/auth/accountantPolicy";
import { INVITE_DAYS, inviteHash } from "@/lib/auth/supervisorInvite";
import { sendAgreementEmail } from "@/lib/email/emailService";

export const dynamic = "force-dynamic";
const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://spv.sulukera.com";

/** Accountants: see and run quotes, agreements and payments only. Admin-managed. */
export async function GET() {
  if (!(await requireAdmin())) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const snap = await adminDb.collection(ACCOUNTANTS).limit(50).get();
  const accountants = snap.docs.map((d) => {
    const x = d.data();
    return { id: d.id, name: x.name, email: x.email, active: x.active === true, invitedAt: x.invitedAt || "", lastSignInAt: x.lastSignInAt || "" };
  });
  return NextResponse.json({ accountants }, { headers: { "Cache-Control": "no-store" } });
}

/** Sends (or re-sends) the password-setup invitation. */
async function invite(id: string, name: string, email: string) {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  await adminDb.collection(ACCOUNTANTS).doc(id).update({
    inviteTokenHash: inviteHash(token),
    inviteExpiresAt: new Date(now.getTime() + INVITE_DAYS * 86400000).toISOString(),
    invitedAt: now.toISOString(),
  });
  await sendAgreementEmail({
    to: email,
    subject: "حسابك في منصة الإشراف | سلوكيرا",
    title: `أهلًا ${name}`,
    paragraphs: [
      "أُنشئ لك حساب المحاسبة في منصة الإشراف: عروض الأسعار، والاتفاقيات، وروابط السداد، ومتابعة الأقساط.",
      `أنشئ كلمة المرور من الزر بالأسفل (الرابط صالح ${INVITE_DAYS} يومًا)، ثم ادخل من ${APP_URL}/ar/login?portal=finance`,
    ],
    button: { label: "إنشاء كلمة المرور", url: `${APP_URL}/api/auth/activate?t=${token}` },
  });
}

export async function POST(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const body = await req.json().catch(() => ({}));

  if (body.action === "resend") {
    const snap = await adminDb.collection(ACCOUNTANTS).doc(String(body.id || "x")).get();
    const x = snap.data();
    if (!snap.exists || !x || x.active !== true) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    await invite(snap.id, String(x.name), String(x.email));
    return NextResponse.json({ success: true });
  }

  const email = String(body.email || "").trim().toLowerCase();
  const name = String(body.name || "").trim().slice(0, 120);
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email === process.env.ADMIN_EMAIL?.trim().toLowerCase())
    return NextResponse.json({ error: "INVALID_DATA", message: "أدخل الاسم وبريدًا صحيحًا." }, { status: 400 });
  const [trainees, supervisors] = await Promise.all([
    adminDb.collection("trainees").where("email", "==", email).limit(1).get(),
    adminDb.collection("supervisors").where("email", "==", email).limit(1).get(),
  ]);
  if (!trainees.empty || !supervisors.empty) return NextResponse.json({ error: "EMAIL_EXISTS", message: "البريد مستخدم لحساب متدرب أو مشرف." }, { status: 409 });

  let uid = "";
  try {
    uid = (await adminAuth.getUserByEmail(email)).uid;
  } catch (e) {
    if ((e as { code?: string }).code !== "auth/user-not-found") throw e;
    uid = (await adminAuth.createUser({ email, displayName: name, emailVerified: false })).uid;
  }
  const claims = (await adminAuth.getUser(uid)).customClaims || {};
  if (claims.role && claims.role !== ACCOUNTANT_ROLE) return NextResponse.json({ error: "EMAIL_ROLE_CONFLICT", message: "البريد مرتبط بصلاحية أخرى." }, { status: 409 });
  await adminAuth.setCustomUserClaims(uid, { ...claims, role: ACCOUNTANT_ROLE });
  const now = new Date().toISOString();
  // A sign-up from «تسجيل جديد» with this email becomes the accountant's login; drop its client record.
  const clientRef = adminDb.collection("clients").doc(uid);
  if ((await clientRef.get()).exists) await clientRef.delete();
  await adminDb.collection(ACCOUNTANTS).doc(uid).set({ name, email, role: ACCOUNTANT_ROLE, active: true, createdAt: now, createdBy: admin.uid, updatedAt: now }, { merge: true });
  await adminDb.collection("activityLog").add({ type: "accountant_created", actorId: admin.uid, message: `إنشاء حساب محاسبة: ${name}`, createdAt: now });
  try {
    await invite(uid, name, email);
  } catch (e) {
    console.error("[accountants] invite:", e);
    return NextResponse.json({ success: true, id: uid, warning: "أُنشئ الحساب لكن تعذّر إرسال الدعوة. استخدم «إعادة إرسال الدعوة»." });
  }
  return NextResponse.json({ success: true, id: uid });
}

/** Turns access on or off; off also signs the accountant out. */
export async function PATCH(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  if (typeof body.active !== "boolean") return NextResponse.json({ error: "INVALID_DATA" }, { status: 400 });
  const ref = adminDb.collection(ACCOUNTANTS).doc(String(body.id || "x"));
  if (!(await ref.get()).exists) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  await ref.update({ active: body.active, updatedAt: new Date().toISOString() });
  if (!body.active) await adminAuth.revokeRefreshTokens(ref.id).catch(() => undefined);
  return NextResponse.json({ success: true });
}
