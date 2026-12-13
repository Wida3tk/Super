// src/lib/actions/supervisorActions.ts
'use server';

import { adminDb } from '@/lib/firebase/admin';
import { getAuthenticatedSupervisor } from '@/lib/auth/serverAuth';
import { AvailabilitySlot } from '@/types';
import { datesInRange } from '@/lib/scheduling/dateRange';

const MAX_SLOTS_PER_ADD = 600;

/**
 * توليد شرائح زمنية تلقائية بفترات 30 دقيقة
 */
function generateSlots(startTime: string, endTime: string): string[] {
  const slots: string[] = [];
  const [startH, startM] = startTime.split(':').map(Number);
  const [endH, endM] = endTime.split(':').map(Number);

  let currentMinutes = startH * 60 + startM;
  const endMinutes = endH * 60 + endM;

  while (currentMinutes + 30 <= endMinutes) {
    const h = Math.floor(currentMinutes / 60).toString().padStart(2, '0');
    const m = (currentMinutes % 60).toString().padStart(2, '0');
    slots.push(`${h}:${m}`);
    currentMinutes += 30;
  }

  return slots;
}

/**
 * إضافة أوقات متاحة للمشرف، ليوم واحد أو لفترة تواريخ وأيام محددة
 */
export async function addAvailability(
  supervisorId: string,
  range: { from: string; to?: string; weekdays?: number[] },
  startTime: string,
  endTime: string
): Promise<{ success: boolean; slotsCreated: number; days?: number; error?: string }> {
  const supervisor = await getAuthenticatedSupervisor();
  if (!supervisor) {
    return { success: false, slotsCreated: 0, error: 'UNAUTHORIZED' };
  }
  if (supervisor.id !== supervisorId) {
    return { success: false, slotsCreated: 0, error: 'FORBIDDEN' };
  }

  const all = datesInRange(range?.from, range?.to, range?.weekdays);
  if (!all) return { success: false, slotsCreated: 0, error: 'INVALID_DATE_RANGE' };
  // Riyadh "today": a past day never gets new slots.
  const today = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
  const dates = all.filter((d) => d >= today);
  if (!dates.length) {
    return { success: false, slotsCreated: 0, error: all.length ? 'DATE_IN_PAST' : 'NO_MATCHING_DAYS' };
  }

  const slots = generateSlots(startTime, endTime);
  if (slots.length === 0) {
    return { success: false, slotsCreated: 0, error: 'INVALID_TIME_RANGE' };
  }
  if (slots.length * dates.length > MAX_SLOTS_PER_ADD) {
    return { success: false, slotsCreated: 0, error: 'TOO_MANY_SLOTS' };
  }

  // One read for the whole range, then skip any time that already exists.
  const existing = await adminDb
    .collection('availability')
    .where('supervisorId', '==', supervisorId)
    .where('date', '>=', dates[0])
    .get();
  const taken = new Set(existing.docs.map((d) => `${d.data().date} ${d.data().time}`));

  const batch = adminDb.batch();
  let count = 0;
  for (const date of dates) {
    for (const time of slots) {
      if (taken.has(`${date} ${time}`)) continue;
      const slotData: Omit<AvailabilitySlot, 'id'> = { supervisorId, date, time, isBooked: false };
      batch.set(adminDb.collection('availability').doc(), slotData);
      count++;
    }
  }

  if (count) await batch.commit();
  return { success: true, slotsCreated: count, days: dates.length };
}

/**
 * جلب الشرائح المتاحة لمشرف في تاريخ معين
 */
export async function getAvailableSlots(supervisorId: string, date: string) {
  const snap = await adminDb
    .collection('availability')
    .where('supervisorId', '==', supervisorId)
    .where('date', '==', date)
    .where('isBooked', '==', false)
    .orderBy('time', 'asc')
    .get();

  return snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as AvailabilitySlot));
}

/**
 * جلب الجلسات القادمة للمشرف
 */
export async function getSupervisorUpcomingBookings(supervisorId: string) {
  const today = new Date().toISOString().split('T')[0];

  const snap = await adminDb
    .collection('bookings')
    .where('supervisorId', '==', supervisorId)
    .where('status', '==', 'confirmed')
    .where('date', '>=', today)
    .orderBy('date', 'asc')
    .orderBy('time', 'asc')
    .get();

  return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
}

/**
 * جلب جميع المشرفين النشطين
 */
export async function getActiveSupervisors() {
  const snap = await adminDb
    .collection('supervisors')
    .where('isActive', '==', true)
    .get();

  return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
}

/**
 * حذف موعد متاح
 */
export async function deleteAvailability(slotId: string): Promise<{ success: boolean }> {
  try {
    const supervisor = await getAuthenticatedSupervisor();
    if (!supervisor) return { success: false };

    const slot = await adminDb.collection('availability').doc(slotId).get();
    if (!slot.exists || slot.data()?.supervisorId !== supervisor.id || slot.data()?.isBooked) {
      return { success: false };
    }

    await slot.ref.delete();
    return { success: true };
  } catch {
    return { success: false };
  }
}

/**
 * جلب جميع المواعيد المتاحة لمشرف (للإدارة)
 */
export async function getSupervisorAllSlots(supervisorId: string) {
  const today = new Date().toISOString().split('T')[0];
  const snap = await adminDb
    .collection('availability')
    .where('supervisorId', '==', supervisorId)
    .where('date', '>=', today)
    .orderBy('date', 'asc')
    .get();
  return snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
}
