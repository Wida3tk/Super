import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/serverAuth";
import { activeTraineeCount, allRequests, bookedDuring, decideRequest, endLeave } from "@/lib/supervisor/leaveServer";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await requireAdmin())) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const items = await allRequests();
  // Bookings and trainee counts help the decision, so they are read for waiting requests only.
  const requests = await Promise.all(items.map(async (r) => r.status !== "pending" ? r : {
    ...r, trainees: await activeTraineeCount(r.supervisorId), booked: await bookedDuring(r.supervisorId, r.from, r.until),
  }));
  return NextResponse.json({ requests });
}

export async function POST(request: NextRequest) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const id = String(body.id || "");
  if (!id || id.includes("/") || !["approved", "rejected", "end"].includes(body.action)) return NextResponse.json({ error: "INVALID_DATA" }, { status: 400 });
  const result = body.action === "end" ? await endLeave(id, admin.uid) : await decideRequest(id, body.action, admin.uid, body);
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.error === "NOT_FOUND" ? 404 : 409 });
  return NextResponse.json(result);
}
