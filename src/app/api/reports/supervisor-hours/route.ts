import { NextRequest, NextResponse } from "next/server";
import { verifyBearerSecret } from "@/lib/security/secrets";
import { hoursReport } from "@/lib/admin/hoursReport";

export const dynamic = "force-dynamic";

/** Read-only monthly hours for the administration's home page. */
export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "no-store" };
  if (!verifyBearerSecret(request.headers.get("authorization"), process.env.HOURS_REPORT_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
  }
  const month = request.nextUrl.searchParams.get("month") || "";
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) {
    return NextResponse.json({ error: "INVALID_MONTH" }, { status: 400, headers });
  }
  try {
    const { adminDb } = await import("@/lib/firebase/admin");
    const [supervisors, trainees, sessions, rows] = await Promise.all([
      adminDb.collection("supervisors").select("name", "isActive", "isDemo", "accountType").get(),
      adminDb.collection("trainees").select("name", "isDemo", "status", "onboardingStage", "lifecycleStage", "lifecycleStageChangedAt").get(),
      adminDb.collection("sessions").where("month", "==", month)
        .select("supervisorId", "type", "duration", "month", "date", "traineeIds", "deleted").get(),
      adminDb.collection("fieldworkActivities").where("month", "==", month)
        .select("traineeId", "supervisorId", "date", "month", "duration", "format", "status", "sessionId", "priorCreditId", "activityType", "traineeAcknowledgment").get(),
    ]);
    const list = (snap: { docs: { id: string; data: () => any }[] }) => snap.docs.map((d) => ({ ...d.data(), id: d.id }));
    return NextResponse.json(hoursReport({
      month, supervisors: list(supervisors), trainees: list(trainees), sessions: list(sessions), rows: list(rows),
    }), { headers });
  } catch (error) {
    console.error("Supervisor hours report failed:", error);
    return NextResponse.json({ error: "REPORT_FAILED" }, { status: 503, headers });
  }
}
