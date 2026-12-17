export const runtime = "nodejs";
export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { requireFinance } from "@/lib/auth/serverAuth";
import { clearanceFileName, clearancesCol, readClearancePdf, renderClearancePdf } from "@/lib/clearance/server";
import type { Clearance } from "@/lib/clearance/model";

/** The signed clearance, or an unsigned preview while it waits for the trainee. */
export async function GET(req: NextRequest) {
  if (!(await requireFinance())) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const id = String(req.nextUrl.searchParams.get("id") || "");
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
  const snap = await clearancesCol().doc(id).get();
  if (!snap.exists) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const c = { id: snap.id, ...snap.data() } as Clearance;
  const pdf = c.status === "signed" ? await readClearancePdf(c) : c.status === "signing" ? await renderClearancePdf(c) : null;
  if (!pdf) return NextResponse.json({ error: "NOT_READY" }, { status: 409 });
  const name = c.status === "signed" ? clearanceFileName(c) : `معاينة - ${clearanceFileName(c)}`;
  return new NextResponse(Buffer.from(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, "Cache-Control": "private, no-store" } });
}
