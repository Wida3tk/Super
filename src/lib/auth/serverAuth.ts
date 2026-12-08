import 'server-only';

import { cookies } from 'next/headers';
import { cache } from 'react';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth, adminDb } from '@/lib/firebase/admin';
import { ACCOUNTANT_ROLE, ACCOUNTANTS } from './accountantPolicy';

export interface AuthenticatedSupervisor {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  [key: string]: unknown;
}

export interface AuthenticatedTrainee {
  id: string;
  name: string;
  email: string;
  currentSupervisorId?: string;
  status: string;
  [key: string]: unknown;
}

export function hasActiveTraineeService(trainee: AuthenticatedTrainee): boolean {
  if (!trainee.currentSupervisorId) return false;
  if (trainee.lifecycleStage) return trainee.lifecycleStage === "active_service" && trainee.serviceAccessEnabled !== false;
  return trainee.status === "active";
}

export const getSessionUser = cache(async (): Promise<DecodedIdToken | null> => {
  const sessionCookie = (await cookies()).get('__session')?.value;
  if (!sessionCookie) return null;

  try {
    return await adminAuth.verifySessionCookie(sessionCookie, true);
  } catch {
    return null;
  }
});

export async function requireAdmin(): Promise<DecodedIdToken | null> {
  const user = await getSessionUser();
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();

  if (!user || !adminEmail || user.email?.trim().toLowerCase() !== adminEmail) {
    return null;
  }

  return user;
}

/** The admin, or an active accountant: who may issue quotes, follow payments and approve agreements. */
export async function requireFinance(): Promise<{ user: DecodedIdToken; isAdmin: boolean; name: string } | null> {
  const user = await getSessionUser();
  const email = user?.email?.trim().toLowerCase() || "";
  if (!user || !email) return null;
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (adminEmail && email === adminEmail) return { user, isAdmin: true, name: "الإدارة" };
  if (user.role !== ACCOUNTANT_ROLE) return null;
  const data = (await adminDb.collection(ACCOUNTANTS).doc(user.uid).get()).data();
  if (!data || data.active !== true || String(data.email || "").trim().toLowerCase() !== email) return null;
  return { user, isAdmin: false, name: String(data.name || "المحاسبة") };
}

export async function getAuthenticatedSupervisor(): Promise<AuthenticatedSupervisor | null> {
  const user = await getSessionUser();
  if (!user) return null;

  if (user.role === "administrative_assistant") return null;

  const byUid = await adminDb.collection('supervisors').doc(user.uid).get();
  if (byUid.exists) {
    const data = byUid.data() as Omit<AuthenticatedSupervisor, 'id'>;
    if (data.isActive === false) return null;
    return { id: byUid.id, ...data } as AuthenticatedSupervisor;
  }

  const email = user.email?.trim().toLowerCase();
  if (!email) return null;

  const byEmail = await adminDb
    .collection('supervisors')
    .where('email', '==', email)
    .limit(1)
    .get();

  if (byEmail.empty) return null;
  const doc = byEmail.docs[0];
  const data = doc.data() as Omit<AuthenticatedSupervisor, 'id'>;
  if (data.isActive === false) return null;
  return { id: doc.id, ...data } as AuthenticatedSupervisor;
}

export async function getAuthenticatedTrainee(): Promise<AuthenticatedTrainee | null> {
  const user = await getSessionUser();
  if (!user) return null;
  if (user.role === "administrative_assistant") return null;
  // A verified claim locates the document; live identity/access checks remain.
  if (typeof user.traineeId === "string" && user.traineeId && !user.traineeId.includes("/")) {
    const byClaim = await adminDb.collection('trainees').doc(user.traineeId).get();
    const data = byClaim.data();
    if (byClaim.exists && data && (data.authUid === user.uid || (user.email && String(data.email || '').trim().toLowerCase() === user.email.trim().toLowerCase()))) return { id: byClaim.id, ...data } as AuthenticatedTrainee;
  }

  const byUid = await adminDb.collection('trainees').where('authUid', '==', user.uid).limit(1).get();
  if (!byUid.empty) {
    const doc = byUid.docs[0];
    return { id: doc.id, ...doc.data() } as AuthenticatedTrainee;
  }

  const email = user.email?.trim().toLowerCase();
  if (!email) return null;
  const byEmail = await adminDb.collection('trainees').where('email', '==', email).limit(1).get();
  if (byEmail.empty) return null;
  const doc = byEmail.docs[0];
  return { id: doc.id, ...doc.data() } as AuthenticatedTrainee;
}
