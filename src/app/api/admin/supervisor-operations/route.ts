import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { requireAdmin } from "@/lib/auth/serverAuth";
import { offersSupervision } from "@/lib/admin/accountType";
import { datesInRange } from "@/lib/scheduling/dateRange";

function generateSlots(startTime: string, endTime: string) {
  const [startHour, startMinute] = startTime.split(":").map(Number);
  const [endHour, endMinute] = endTime.split(":").map(Number);
  const slots: string[] = [];
  for (let current = startHour * 60 + startMinute; current + 30 <= endHour * 60 + endMinute; current += 30) {
    slots.push(`${String(Math.floor(current / 60)).padStart(2, "0")}:${String(current % 60).padStart(2, "0")}`);
  }
  return slots;
}

export async function GET(request: NextRequest) {
  if (!(await requireAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const supervisorId = new URL(request.url).searchParams.get("supervisorId");
  if (!supervisorId) return NextResponse.json({ error: "Missing supervisorId" }, { status: 400 });
  const today = new Date().toISOString().slice(0, 10);
  const [supervisor, slots] = await Promise.all([
    adminDb.collection("supervisors").doc(supervisorId).get(),
    adminDb.collection("availability").where("supervisorId", "==", supervisorId).where("date", ">=", today).orderBy("date", "asc").get(),
  ]);
  if (!supervisor.exists) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ supervisor: { id: supervisor.id, ...supervisor.data() }, slots: slots.docs.map((doc) => ({ id: doc.id, ...doc.data() })) });
}

export async function POST(request: NextRequest) {
  if (!(await requireAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json();
  const supervisorRef = adminDb.collection("supervisors").doc(body.supervisorId || "");
  const supervisor = await supervisorRef.get();
  if (!supervisor.exists) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (body.action === "seats") {
    if (!offersSupervision(supervisor.data())) return NextResponse.json({ error: "CONSULTANTS_HAVE_NO_SEATS" }, { status: 409 });
    const seats = Number(body.seats);
    if (!Number.isInteger(seats) || seats < 0 || seats > 10000) return NextResponse.json({ error: "Invalid seats" }, { status: 400 });
    await supervisorRef.update({ availableSeats: seats, updatedAt: new Date().toISOString() });
    return NextResponse.json({ success: true });
  }
  if (body.action === "availability") {
    const today = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
    // `fromDate`/`toDate`/`weekdays` cover a range; a bare `date` still adds a single day.
    const all = datesInRange(body.fromDate ?? body.date, body.toDate, body.weekdays);
    if (!all) return NextResponse.json({ error: "INVALID_DATE_RANGE" }, { status: 400 });
    const dates = all.filter((d) => d >= today);
    if (!dates.length) return NextResponse.json({ error: all.length ? "DATE_IN_PAST" : "NO_MATCHING_DAYS" }, { status: 400 });
    const times = generateSlots(body.startTime, body.endTime);
    if (!times.length) return NextResponse.json({ error: "INVALID_TIME_RANGE" }, { status: 400 });
    if (times.length * dates.length > 600) return NextResponse.json({ error: "TOO_MANY_SLOTS" }, { status: 400 });
    const existing = await adminDb.collection("availability").where("supervisorId", "==", body.supervisorId).where("date", ">=", dates[0]).get();
    const existingTimes = new Set(existing.docs.map((doc) => `${doc.data().date} ${doc.data().time}`));
    const batch = adminDb.batch();
    let created = 0;
    for (const date of dates) for (const time of times) {
      if (existingTimes.has(`${date} ${time}`)) continue;
      batch.set(adminDb.collection("availability").doc(), { supervisorId: body.supervisorId, date, time, isBooked: false });
      created++;
    }
    if (created) await batch.commit();
    return NextResponse.json({ success: true, created, days: dates.length });
  }
  return NextResponse.json({ error: "Invalid action" }, { status: 400 });
}

export async function DELETE(request: NextRequest) {
  if (!(await requireAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { slotId, supervisorId } = await request.json();
  const slot = await adminDb.collection("availability").doc(slotId || "").get();
  if (!slot.exists || slot.data()?.supervisorId !== supervisorId) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (slot.data()?.isBooked) return NextResponse.json({ error: "SLOT_BOOKED" }, { status: 409 });
  await slot.ref.delete();
  return NextResponse.json({ success: true });
}
