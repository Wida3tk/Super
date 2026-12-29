import "server-only";

import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { getAuthenticatedSupervisor, getSessionUser, requireAdmin } from "@/lib/auth/serverAuth";
import { sendCompetencyEmail } from "@/lib/email/emailService";
import { COMPETENCY_COLLECTION, type Assessment } from "./model";

export const COLLECTION = COMPETENCY_COLLECTION;
export const col = () => adminDb.collection(COLLECTION);

export type Role = "admin" | "evaluator" | "clinical" | "candidate";
export interface Actor { role: Role; id: string; email: string; name: string; supervisor?: Record<string, unknown> }

export async function loadAssessment(id: string) {
  if (!id || id.includes("/")) return null;
  const snap = await col().doc(id).get();
  return snap.exists ? ({ id: snap.id, ...snap.data() } as Assessment) : null;
}

export const boardOf = (credential: string) => /^(QBA|QASP-S|ABAT)$/i.test(credential) ? "QABA" : /BCBA|BCaBA/i.test(credential) ? "BACB" : credential === "LBA" ? "State licensure board" : credential;

/** The clinical supervisor (master's level) who signs second. */
export async function clinicalSigner() {
  const snap = await adminDb.collection("supervisors").where("clinicalSigner", "==", true).limit(1).get();
  return snap.empty ? null : ({ id: snap.docs[0].id, ...snap.docs[0].data() } as Record<string, any>);
}

/** The signed-in candidate's current assessment (the most recent one for their email). */
export async function currentCandidateAssessment() {
  const user = await getSessionUser();
  const email = user?.email?.trim().toLowerCase();
  if (!email) return null;
  const snap = await col().where("email", "==", email).get();
  if (snap.empty) return null;
  const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Assessment).sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  return docs[0];
}

/**
 * Who may act on an assessment, and as what. Supervisors need the competency
 * permission the admin grants; an evaluator sees only the candidates linked to
 * them, the clinical supervisor only those waiting for (or past) their signature.
 */
export async function actorFor(a: Assessment): Promise<Actor | null> {
  const admin = await requireAdmin();
  if (admin) return { role: "admin", id: admin.uid, email: String(admin.email || ""), name: "الإدارة" };
  const supervisor = await getAuthenticatedSupervisor();
  if (supervisor) {
    if (supervisor.competencyEvaluator === true && a.evaluatorId === supervisor.id) return { role: "evaluator", id: supervisor.id, email: supervisor.email, name: supervisor.name, supervisor };
    if (supervisor.clinicalSigner === true && ["clinical", "send", "done"].includes(a.stage)) return { role: "clinical", id: supervisor.id, email: supervisor.email, name: supervisor.name, supervisor };
    return null;
  }
  const user = await getSessionUser();
  if (user?.email && user.email.trim().toLowerCase() === a.email) return { role: "candidate", id: user.uid, email: a.email, name: a.name };
  return null;
}

export async function supervisorById(id?: string | null) {
  if (!id) return null;
  const snap = await adminDb.collection("supervisors").doc(id).get();
  return snap.exists ? ({ id: snap.id, ...snap.data() } as Record<string, any>) : null;
}

export async function log(assessmentId: string, action: string, by: string, detail: Record<string, unknown> = {}) {
  await col().doc(assessmentId).collection("history").add({ action, by, detail, at: new Date().toISOString() });
}

/** Emails never block a step: a failure is logged and the step stands. */
export async function notify(data: Parameters<typeof sendCompetencyEmail>[0]) {
  if (!data.to) return;
  try { await sendCompetencyEmail(data); } catch (error) { console.error("competency email failed", error); }
}

/** Creates (or reuses) the candidate's login and returns a password set-up link. */
export async function candidateInviteLink(email: string, name: string) {
  let user;
  try { user = await adminAuth.getUserByEmail(email); }
  catch (error) {
    if ((error as { code?: string }).code !== "auth/user-not-found") throw error;
    user = await adminAuth.createUser({ email, displayName: name, emailVerified: false });
  }
  const link = await adminAuth.generatePasswordResetLink(email);
  const code = new URL(link).searchParams.get("oobCode");
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://super-gray-zeta.vercel.app";
  return { uid: user.uid, link: code ? `${appUrl}/ar/setup-password?oobCode=${encodeURIComponent(code)}` : link };
}

export function publicAssessment(a: Assessment) {
  return JSON.parse(JSON.stringify(a)) as Assessment;
}
