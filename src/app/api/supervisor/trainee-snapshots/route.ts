import { NextRequest, NextResponse } from 'next/server';
import { adminDb } from '@/lib/firebase/admin';
import { getAuthenticatedSupervisor } from '@/lib/auth/serverAuth';

export async function GET(req: NextRequest) {
  const supervisor = await getAuthenticatedSupervisor();
  if (!supervisor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const traineeId = searchParams.get('traineeId');
  if (!traineeId) return NextResponse.json({ error: 'Missing traineeId' }, { status: 400 });

  const snap = await adminDb.collection('monthlySnapshots')
    .where('supervisorId', '==', supervisor.id)
    .where('traineeId', '==', traineeId)
    .orderBy('month', 'desc')
    .get();

  const approvals = await adminDb.collection('monthlyApprovals').where('traineeId', '==', traineeId).get();
  const lockedMonths = new Set(approvals.docs.filter(d => d.data().locked).map(d => d.data().month));
  const snapshots = snap.docs.map(d => ({ id: d.id, ...d.data(), locked: lockedMonths.has(d.data().month) }));
  return NextResponse.json({ snapshots });
}
