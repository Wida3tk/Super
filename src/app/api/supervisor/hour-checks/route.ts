import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSupervisor } from "@/lib/auth/serverAuth";
import { answerCheck, checksForSupervisor } from "@/lib/hourChecks/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  const supervisor = await getAuthenticatedSupervisor();
  if (!supervisor) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  return NextResponse.json({ trainees: await checksForSupervisor(supervisor.id) });
}

export async function POST(request: NextRequest) {
  const supervisor = await getAuthenticatedSupervisor();
  if (!supervisor) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const traineeId = String(body.traineeId || "");
  const key = String(body.key || "");
  if (!traineeId || traineeId.includes("/") || !key || !["confirm", "exclude", "correct"].includes(body.action))
    return NextResponse.json({ error: "INVALID_DATA" }, { status: 400 });
  const error = await answerCheck({ id: supervisor.id, name: String((supervisor as { name?: string }).name || "") },
    { traineeId, key, action: body.action, rowId: String(body.rowId || ""), reason: String(body.reason || ""), correction: body.correction });
  if (error) return NextResponse.json({ error }, { status: error === "FORBIDDEN" ? 403 : error === "INVALID_DATA" ? 400 : 409 });
  return NextResponse.json({ ok: true, trainees: await checksForSupervisor(supervisor.id) });
}
