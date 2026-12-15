export const runtime = "nodejs";
export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSupervisor, requireAdmin } from "@/lib/auth/serverAuth";
import { certificatesCol } from "@/lib/meetings/server";
import { certificateFileName, certificatePdf } from "@/lib/meetings/certificate";

/** Downloads an issued attendance certificate: its supervisor or the admin only. */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id") || "";
  if (!id || id.length > 300 || id.includes("/")) return NextResponse.json({ error: "INVALID_DATA" }, { status: 400 });
  const snap = await certificatesCol().doc(id).get();
  const c = snap.data();
  if (!c || c.status !== "issued") return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const supervisor = await getAuthenticatedSupervisor();
  if (supervisor?.id !== c.supervisorId && !(await requireAdmin())) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const data = { number: String(c.number), supervisorName: String(c.supervisorName), title: String(c.title), date: String(c.date) };
  const pdf = await certificatePdf(data);
  return new NextResponse(Buffer.from(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(certificateFileName(data))}`, "Cache-Control": "private, no-store" },
  });
}
