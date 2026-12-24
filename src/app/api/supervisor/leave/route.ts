import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSupervisor } from "@/lib/auth/serverAuth";
import { bookedDuring, cancelRequest, submitRequest, supervisorRequests } from "@/lib/supervisor/leaveServer";
import { leaveOpen, riyadhToday } from "@/lib/trainee/leave";

export const dynamic = "force-dynamic";

async function me() {
  const s = await getAuthenticatedSupervisor();
  return s && (s as { accountType?: string }).accountType !== "evaluator" ? s : null;
}

export async function GET() {
  const supervisor = await me();
  if (!supervisor) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const items = await supervisorRequests(supervisor.id);
  const today = riyadhToday();
  // Only the open request needs its bookings checked.
  const open = items.find((r) => r.status === "pending" || (r.status === "approved" && !r.endedAt && r.until > today));
  return NextResponse.json({
    requests: items.map(({ id, from, until, reason, coverage, shortNotice, status, adminNote, createdAt, endedAt }) => ({ id, from, until, reason, coverage, shortNotice, status, adminNote, createdAt, endedAt })),
    booked: open ? { id: open.id, ...(await bookedDuring(supervisor.id, open.from, open.until)) } : null,
    canRequest: !items.some((r) => r.status === "pending") && !leaveOpen((supervisor as { leave?: never }).leave, today),
  });
}

export async function POST(request: NextRequest) {
  const supervisor = await me();
  if (!supervisor) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const result = body.action === "cancel"
    ? await cancelRequest(supervisor.id, String(body.id || "-").replaceAll("/", "-"))
    : await submitRequest({ id: supervisor.id, name: supervisor.name }, body);
  if ("error" in result) {
    const error = result.error || "INVALID_DATA";
    const status = error === "NOT_FOUND" ? 404 : ["PENDING_EXISTS", "LEAVE_EXISTS", "NOT_PENDING"].includes(error) ? 409 : 400;
    return NextResponse.json({ error }, { status });
  }
  return NextResponse.json(result);
}
