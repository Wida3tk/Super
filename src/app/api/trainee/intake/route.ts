import { awayOn } from "@/lib/supervisor/leave";
import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { getAuthenticatedTrainee } from "@/lib/auth/serverAuth";
import { createBooking } from "@/lib/actions/bookingActions";
import { offersSupervision } from "@/lib/admin/accountType";
import { intakeAllowsBooking, intakeOpen, type Intake } from "@/lib/onboarding/intake";
import { decideIntakeWithoutBooking, ignoredPassword } from "@/lib/onboarding/intakeServer";

export const dynamic = "force-dynamic";
const riyadhToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());

/** The supervisors a paid interview request allows, each with its open interview slots. */
export async function GET() {
  const trainee = await getAuthenticatedTrainee();
  if (!trainee) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const intake = (trainee as { intake?: Intake }).intake;
  if (!intakeOpen(intake)) return NextResponse.json({ intake: null, supervisors: [] });
  const status = intake.status;
  if (!["awaiting_booking", "declined"].includes(status)) return NextResponse.json({ intake: { status }, supervisors: [] });
  const docs = intake.supervisorScope === "all"
    ? (await adminDb.collection("supervisors").limit(200).get()).docs
    : (await adminDb.getAll(...intake.supervisorIds.map((id) => adminDb.collection("supervisors").doc(id)))).filter((d) => d.exists);
  const providers = docs.filter((d) => {
    const s = d.data() || {};
    return s.isActive !== false && !s.isDemo && offersSupervision(s) && Number(s.availableSeats || 0) > 0 && intakeAllowsBooking(intake, d.id);
  });
  const today = riyadhToday();
  const supervisors = await Promise.all(providers.map(async (d) => {
    const slots = await adminDb.collection("availability").where("supervisorId", "==", d.id).where("isBooked", "==", false).where("date", ">=", today).limit(60).get();
    return {
      id: d.id, name: String(d.data()?.name || ""), title: String(d.data()?.title || d.data()?.credential || ""),
      slots: slots.docs.map((s) => ({ id: s.id, date: String(s.data().date), time: String(s.data().time) }))
        .filter((s) => !awayOn(d.data()?.leave, s.date) && new Date(`${s.date}T${s.time}:00+03:00`) > new Date())
        .sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`)),
    };
  }));
  return NextResponse.json({ intake: { status }, supervisors: supervisors.filter((s) => s.slots.length).sort((a, b) => a.name.localeCompare(b.name, "ar")) },
    { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const trainee = await getAuthenticatedTrainee();
  if (!trainee) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const data = trainee as unknown as { email?: string; name?: string; phone?: string; intake?: Intake };
  const email = String(data.email || "").trim().toLowerCase();
  if (body.action === "decide") {
    if (!["continue", "decline"].includes(body.decision)) return NextResponse.json({ error: "INVALID_DATA" }, { status: 400 });
    const result = await decideIntakeWithoutBooking(email, body.decision);
    if (!result) return NextResponse.json({ error: "WRONG_STATUS" }, { status: 409 });
    return NextResponse.json({ success: true, status: result.status });
  }
  if (body.action === "book") {
    const supervisorId = typeof body.supervisorId === "string" ? body.supervisorId : "";
    const slotId = typeof body.slotId === "string" ? body.slotId : "";
    if (!supervisorId || !slotId || supervisorId.includes("/") || slotId.includes("/")) return NextResponse.json({ error: "INVALID_DATA" }, { status: 400 });
    if (!intakeAllowsBooking(data.intake, supervisorId)) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    const slot = (await adminDb.collection("availability").doc(slotId).get()).data();
    if (!slot || slot.supervisorId !== supervisorId) return NextResponse.json({ error: "SLOT_NOT_AVAILABLE" }, { status: 409 });
    // createBooking re-checks the request server-side from the session; the password is ignored for an own-account booking.
    const result = await createBooking({
      studentName: String(data.name || ""), studentEmail: email, studentPhone: String(data.phone || ""), password: ignoredPassword(),
      supervisorId, availabilitySlotId: slotId, date: String(slot.date), time: String(slot.time), bookingType: "initial_interview",
    }, "ar");
    if (!result.success) return NextResponse.json({ error: result.error || "BOOKING_FAILED" }, { status: 409 });
    return NextResponse.json({ success: true, bookingId: result.bookingId });
  }
  return NextResponse.json({ error: "ACTION_NOT_ALLOWED" }, { status: 400 });
}
