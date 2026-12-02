import { NextRequest, NextResponse } from "next/server";
import { activationLink } from "@/lib/auth/supervisorInvite";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The link in a supervisor's invitation email: a fresh password-setup page, or the login page when it has expired. */
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("t") || "";
  const link = await activationLink(token).catch(() => null);
  const target = link || new URL("/ar/login?invite=expired", request.url).toString();
  return NextResponse.redirect(target, { headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
