import "server-only";
import { createHash, randomBytes } from "crypto";
import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { ACCOUNTANTS } from "./accountantPolicy";
import { sendSupervisorInvitationEmail, sendTraineeActivationEmail } from "@/lib/email/emailService";

/**
 * Account invitations for supervisors and trainees. Firebase password-setup
 * codes expire within an hour, so the email carries our own link, valid for
 * INVITE_DAYS, which mints a fresh Firebase code each time it is opened.
 * Only the token's hash is stored.
 */
export const INVITE_DAYS = 14;
const appUrl = () => process.env.NEXT_PUBLIC_APP_URL || "https://super-gray-zeta.vercel.app";
export const inviteHash = (token: string) => createHash("sha256").update(token).digest("hex");

type Account = { id: string; name?: string; email?: string; accountType?: string; authUid?: string; isActive?: boolean; currentSupervisorId?: string | null };
type Kind = "supervisor" | "trainee";
const COLLECTION: Record<Kind, string> = { supervisor: "supervisors", trainee: "trainees" };

async function prepareAuth(kind: Kind, account: Account, email: string) {
  let uid = account.authUid || "";
  try { uid = (await adminAuth.getUserByEmail(email)).uid; }
  catch (error) {
    if ((error as { code?: string }).code !== "auth/user-not-found") throw error;
    uid = (await adminAuth.createUser({ email, displayName: String(account.name || ""), emailVerified: false })).uid;
  }
  const claims = (await adminAuth.getUser(uid)).customClaims || {};
  const allowed = kind === "trainee" ? ["trainee"] : ["supervisor", "consultant"];
  if (claims.role && !allowed.includes(String(claims.role))) throw new Error("EMAIL_ROLE_CONFLICT");
  await adminAuth.setCustomUserClaims(uid, kind === "trainee"
    ? { ...claims, role: "trainee", traineeId: account.id }
    : { ...claims, role: account.accountType === "consultant" ? "consultant" : "supervisor", supervisorId: account.id });
  return uid;
}

async function invite(kind: Kind, account: Account, mail?: (activationLink: string) => Promise<void>, opts: { reset?: boolean } = {}) {
  const email = String(account.email || "").trim().toLowerCase();
  if (!email.includes("@")) throw new Error("MISSING_EMAIL");
  const uid = await prepareAuth(kind, account, email);
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const activationLink = `${appUrl()}/api/auth/activate?t=${token}`;
  if (mail) await mail(activationLink);
  else if (kind === "supervisor") {
    const traineeCount = (await adminDb.collection("trainees").where("currentSupervisorId", "==", account.id).where("status", "==", "active").count().get()).data().count;
    await sendSupervisorInvitationEmail({ name: String(account.name || ""), email, activationLink, guideLink: `${appUrl()}/ar/supervisor-guide`, traineeCount });
  } else {
    const supervisor = account.currentSupervisorId ? (await adminDb.collection("supervisors").doc(String(account.currentSupervisorId)).get()).data() : undefined;
    await sendTraineeActivationEmail({ name: String(account.name || ""), email, activationLink, guideLink: `${appUrl()}/ar/trainee-guide`, supervisorName: String(supervisor?.name || "") });
  }
  await adminDb.collection(COLLECTION[kind]).doc(account.id).update({
    authUid: uid,
    ...(kind === "supervisor" ? { isActive: true } : {}),
    // A password reset keeps the account's status: only the link changes.
    ...(opts.reset ? { passwordResetSentAt: now.toISOString() } : { accountStatus: "invited", invitedAt: now.toISOString() }),
    inviteTokenHash: inviteHash(token),
    inviteExpiresAt: new Date(now.getTime() + INVITE_DAYS * 86400000).toISOString(),
    updatedAt: now.toISOString(),
  });
  return { id: account.id, name: account.name, email };
}

export const inviteSupervisor = (supervisor: Account) => invite("supervisor", supervisor);
export const inviteTrainee = (trainee: Account) => invite("trainee", trainee);
/** The same activation link inside a message of the caller's choosing (paid interview requests). */
export const inviteTraineeWith = (trainee: Account, mail: (activationLink: string) => Promise<void>) => invite("trainee", trainee, mail);
/** A fresh password-setup link for an existing trainee account, without changing its invitation status. */
export const resetTraineePassword = (trainee: Account, mail: (link: string) => Promise<void>) => invite("trainee", trainee, mail, { reset: true });

/** Turn an invitation token into a fresh Firebase password-setup link, or null when it is unknown or expired. */
export async function activationLink(token: string) {
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const hash = inviteHash(token);
  for (const kind of ["supervisor", "trainee"] as Kind[]) {
    const snap = await adminDb.collection(COLLECTION[kind]).where("inviteTokenHash", "==", hash).limit(1).get();
    const account = snap.docs[0]?.data();
    if (!account) continue;
    if (!account.email || String(account.inviteExpiresAt || "") < new Date().toISOString() || (kind === "supervisor" && account.isActive === false)) return null;
    const link = await adminAuth.generatePasswordResetLink(String(account.email).trim().toLowerCase());
    const code = new URL(link).searchParams.get("oobCode");
    return code ? `${appUrl()}/ar/setup-password?oobCode=${encodeURIComponent(code)}` : link;
  }
  // Accountants are invited the same way (see /api/admin/accountants).
  const accountant = (await adminDb.collection(ACCOUNTANTS).where("inviteTokenHash", "==", hash).limit(1).get()).docs[0]?.data();
  if (!accountant?.email || accountant.active !== true || String(accountant.inviteExpiresAt || "") < new Date().toISOString()) return null;
  const link = await adminAuth.generatePasswordResetLink(String(accountant.email).trim().toLowerCase());
  const code = new URL(link).searchParams.get("oobCode");
  return code ? `${appUrl()}/ar/setup-password?oobCode=${encodeURIComponent(code)}` : link;
}
