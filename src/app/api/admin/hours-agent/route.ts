import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/serverAuth";
import { undoAnswer } from "@/lib/hourChecks/server";
import { agentReport, dismissReview, ignoreFile, linkFile, runHoursAgent, setLocking } from "@/lib/hoursAgent/run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  if (!(await requireAdmin())) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  return NextResponse.json(await agentReport());
}

export async function POST(request: NextRequest) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  if (body.action === "run") {
    const { busy, error, remaining, checked } = await runHoursAgent();
    return NextResponse.json({ busy: !!busy, error: error || null, remaining: remaining || 0, checked: checked || 0 });
  }
  if (body.action === "lock" || body.action === "unlock") {
    await setLocking(body.action === "lock", admin.uid);
    return NextResponse.json({ ok: true });
  }
  const id = String(body.id || "");
  if (body.action === "undo") {
    const error = await undoAnswer(id, admin.uid);
    return error ? NextResponse.json({ error }, { status: 409 }) : NextResponse.json({ ok: true });
  }
  const done = body.action === "dismiss" ? await dismissReview(id, admin.uid)
    : body.action === "link" ? await linkFile(id, String(body.traineeId || ""), admin.uid)
      : body.action === "ignore" ? await ignoreFile(id, admin.uid) : false;
  return done ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "INVALID_DATA" }, { status: 400 });
}
