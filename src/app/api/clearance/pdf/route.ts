export const runtime = "nodejs";
export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { clearanceByToken, clearanceFileName, readClearancePdf } from "@/lib/clearance/server";

/** The trainee's signed copy, through their own link. */
export async function GET(req: NextRequest) {
  const c = await clearanceByToken(String(req.nextUrl.searchParams.get("t") || ""));
  if (!c || c.status !== "signed") return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const pdf = await readClearancePdf(c);
  if (!pdf) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  return new NextResponse(Buffer.from(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(clearanceFileName(c))}`, "Cache-Control": "private, no-store" } });
}
