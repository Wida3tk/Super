export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSupervisor, getAuthenticatedTrainee } from "@/lib/auth/serverAuth";
import { saveSurvey } from "@/lib/satisfaction/server";

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  if (body.role !== "trainee" && body.role !== "supervisor") return NextResponse.json({ error: "INVALID_DATA" }, { status: 400 });
  const person = body.role === "trainee" ? await getAuthenticatedTrainee() : await getAuthenticatedSupervisor();
  if (!person) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const result = await saveSurvey(body.role, person, body);
  if ("error" in result) return NextResponse.json(result, { status: result.error === "INCOMPLETE" ? 400 : 409 });
  return NextResponse.json(result);
}
