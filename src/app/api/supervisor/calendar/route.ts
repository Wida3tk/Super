export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { getAuthenticatedSupervisor } from "@/lib/auth/serverAuth";
import { buildCalendarEvents, calendarWindow } from "@/lib/calendar/supervisorCalendar";

type Doc = Record<string, unknown> & { id: string };
const docs = (snap: FirebaseFirestore.QuerySnapshot): Doc[] => snap.docs.map((d) => ({ id: d.id, ...d.data() }));

/** The signed-in supervisor's interviews, consultations, supervision sessions and open slots for a date window. */
export async function GET(req: NextRequest) {
  const supervisor = await getAuthenticatedSupervisor();
  if (!supervisor) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const window = calendarWindow(req.nextUrl.searchParams.get("from"), req.nextUrl.searchParams.get("to"));
  if (!window) return NextResponse.json({ error: "INVALID_RANGE" }, { status: 400 });
  const mine = (name: string) => adminDb.collection(name).where("supervisorId", "==", supervisor.id).where("date", ">=", window.from).get();
  const [bookings, availability, appointments, sessionSlots] = await Promise.all([
    mine("bookings"), mine("availability"), mine("supervisionAppointments"), mine("supervisionSlots"),
  ]);
  const events = buildCalendarEvents(
    { bookings: docs(bookings), availability: docs(availability), appointments: docs(appointments), sessionSlots: docs(sessionSlots) },
    window.from,
    window.to,
  );
  return NextResponse.json({ events, consultant: supervisor.accountType === "consultant" });
}
