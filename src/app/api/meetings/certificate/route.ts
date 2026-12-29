export const runtime = "nodejs";
export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedSupervisor, requireAdmin } from "@/lib/auth/serverAuth";
import { CERTIFICATE_TEMPLATE } from "@/lib/meetings/model";
import { certificatesCol, previewCertificate } from "@/lib/meetings/server";
import { certificateFileName, certificatePdf, type CertificateData } from "@/lib/meetings/certificate";

const validId = (v: string) => !!v && v.length <= 300 && !v.includes("/");
async function pdfResponse(data: CertificateData, disposition: "attachment" | "inline") {
  const pdf = await certificatePdf(data);
  return new NextResponse(Buffer.from(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(certificateFileName(data))}`, "Cache-Control": "private, no-store" },
  });
}

/** Downloads an issued certificate (its supervisor or the admin only), or previews one before it is sent (admin only). */
export async function GET(req: NextRequest) {
  const meeting = req.nextUrl.searchParams.get("meeting") || "", supervisorId = req.nextUrl.searchParams.get("supervisor") || "";
  if (meeting) {
    if (!(await requireAdmin())) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    const data = validId(meeting) && validId(supervisorId) ? await previewCertificate(meeting, supervisorId) : null;
    return data ? pdfResponse(data, "inline") : NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }
  const id = req.nextUrl.searchParams.get("id") || "";
  if (!validId(id)) return NextResponse.json({ error: "INVALID_DATA" }, { status: 400 });
  const c = (await certificatesCol().doc(id).get()).data();
  if (!c || c.status !== "issued" || c.template !== CERTIFICATE_TEMPLATE) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const supervisor = await getAuthenticatedSupervisor();
  if (supervisor?.id !== c.supervisorId && !(await requireAdmin())) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  return pdfResponse({ number: String(c.number), name: String(c.name), title: String(c.title), date: String(c.date), kind: c.kind === "presenter" ? "presenter" : "attendee" }, "attachment");
}
