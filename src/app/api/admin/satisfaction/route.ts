export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/serverAuth";
import { parseTargets } from "@/lib/satisfaction/indicators";
import { saveTargets } from "@/lib/satisfaction/server";

/** Saves the target lines shown on the satisfaction charts. */
export async function POST(request: NextRequest) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const targets = parseTargets(await request.json().catch(() => null));
  if (!targets) return NextResponse.json({ error: "INVALID_DATA" }, { status: 400 });
  await saveTargets(targets, admin.email || "admin");
  return NextResponse.json({ ok: true });
}
