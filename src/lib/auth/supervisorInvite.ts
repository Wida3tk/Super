import "server-only";
import { createHash, randomBytes } from "crypto";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { sendSupervisorInvitationEmail } from "@/lib/email/emailService";

/**
 * Supervisor invitations. Firebase password-setup codes expire within an hour,
 * so the email carries our own link, valid for INVITE_DAYS, which mints a fresh
 * Firebase code each time it is opened. Only the token's hash is stored.
 */
export const INVITE_DAYS = 14;
const appUrl = () => process.env.NEXT_PUBLIC_APP_URL || "https://super-gray-zeta.vercel.app";
export const inviteHash = (token: string) => createHash("sha256").update(token).digest("hex");

type Supervisor = { id: string; name?: string; email?: string; accountType?: string; authUid?: string; isActive?: boolean };

export async function inviteSupervisor(supervisor: Supervisor) {
  const email = String(supervisor.email || "").trim().toLowerCase();
  if (!email.includes("@")) throw new Error("MISSING_EMAIL");
  let uid = supervisor.authUid || "";
  try { uid = (await adminAuth.getUserByEmail(email)).uid; }
  catch (error) {
    if ((error as { code?: string }).code !== "auth/user-not-found") throw error;
    uid = (await adminAuth.createUser({ email, displayName: String(supervisor.name || ""), emailVerified: false })).uid;
  }
  const claims = (await adminAuth.getUser(uid)).customClaims || {};
  if (claims.role && !["supervisor", "consultant"].includes(String(claims.role))) throw new Error("EMAIL_ROLE_CONFLICT");
  await adminAuth.setCustomUserClaims(uid, { ...claims, role: supervisor.accountType === "consultant" ? "consultant" : "supervisor", supervisorId: supervisor.id });

  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const traineeCount = (await adminDb.collection("trainees").where("currentSupervisorId", "==", supervisor.id).where("status", "==", "active").count().get()).data().count;
  await sendSupervisorInvitationEmail({
    name: String(supervisor.name || ""),
    email,
    activationLink: `${appUrl()}/api/auth/activate?t=${token}`,
    guideLink: `${appUrl()}/ar/supervisor-guide`,
    traineeCount,
  });
  await adminDb.collection("supervisors").doc(supervisor.id).update({
    authUid: uid,
    isActive: true,
    accountStatus: "invited",
    invitedAt: now.toISOString(),
    inviteTokenHash: inviteHash(token),
    inviteExpiresAt: new Date(now.getTime() + INVITE_DAYS * 86400000).toISOString(),
    updatedAt: now.toISOString(),
  });
  return { id: supervisor.id, name: supervisor.name, email };
}

/** Turn an invitation token into a fresh Firebase password-setup link, or null when it is unknown or expired. */
export async function activationLink(token: string) {
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const snap = await adminDb.collection("supervisors").where("inviteTokenHash", "==", inviteHash(token)).limit(1).get();
  const supervisor = snap.docs[0]?.data();
  if (!supervisor || !supervisor.email || String(supervisor.inviteExpiresAt || "") < new Date().toISOString() || supervisor.isActive === false) return null;
  const link = await adminAuth.generatePasswordResetLink(String(supervisor.email).trim().toLowerCase());
  const code = new URL(link).searchParams.get("oobCode");
  return code ? `${appUrl()}/ar/setup-password?oobCode=${encodeURIComponent(code)}` : link;
}
