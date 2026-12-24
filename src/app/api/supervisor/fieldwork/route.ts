export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { adminDb } from '@/lib/firebase/admin';
import { getAuthenticatedSupervisor } from '@/lib/auth/serverAuth';
import { syncTraineeFieldworkTotals } from '@/lib/fieldwork/syncTotals';
import { MONTH_LOCKED_MESSAGE } from '@/lib/supervision/monthLock';

export async function GET() {
  const supervisor = await getAuthenticatedSupervisor();
  if (!supervisor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const snap = await adminDb.collection('fieldworkActivities')
    .where('supervisorId', '==', supervisor.id).where('status', '==', 'submitted').limit(500).get();
  return NextResponse.json({ activities: snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as any)) });
}

export async function PATCH(req: NextRequest) {
  const supervisor = await getAuthenticatedSupervisor();
  if (!supervisor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id, action, note, updatedAt } = await req.json();
  const statuses: Record<string, string> = { approve: 'approved', revision: 'revision_requested', reject: 'rejected' };
  if (!id || !statuses[action]) return NextResponse.json({ error: 'INVALID_ACTION' }, { status: 400 });
  const ref = adminDb.collection('fieldworkActivities').doc(id);
  const now = new Date().toISOString();
  // The lock is read with the row, so a month closed meanwhile is never changed.
  const result = await adminDb.runTransaction(async tx => {
    const activity = (await tx.get(ref)).data();
    if (!activity || activity.supervisorId !== supervisor.id || activity.status !== 'submitted') return { status: 403, error: 'FORBIDDEN' };
    // The trainee may correct submitted hours; the supervisor only decides on what they saw.
    if (updatedAt && activity.updatedAt && updatedAt !== activity.updatedAt) return { status: 409, error: 'ENTRY_CHANGED' };
    const approval = await tx.get(adminDb.collection('monthlyApprovals').doc(`${activity.traineeId}_${activity.month}`));
    if (approval.data()?.locked) return { status: 409, error: MONTH_LOCKED_MESSAGE };
    tx.update(ref, {
      status: statuses[action], reviewerNote: String(note || '').trim().slice(0, 1000),
      reviewedAt: now, updatedAt: now, reviewedBy: supervisor.id,
    });
    return { traineeId: String(activity.traineeId || '') };
  });
  if (result.error) return NextResponse.json({ error: result.error }, { status: result.status });
  await syncTraineeFieldworkTotals(String(result.traineeId));
  return NextResponse.json({ success: true });
}
