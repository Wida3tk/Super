import { NextRequest, NextResponse } from "next/server";
import { runHoursAgent } from "@/lib/hoursAgent/run";
import { verifyBearerSecret } from "@/lib/security/secrets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  if (!verifyBearerSecret(request.headers.get("authorization"), process.env.CRON_SECRET)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const result = await runHoursAgent();
  return NextResponse.json({ busy: result.busy || false, stopped: result.stopped || false, error: result.error || null, listed: result.listed, checked: result.checked, remaining: result.remaining, failed: result.failed?.length || 0 }, { status: result.error ? 500 : 200 });
}
