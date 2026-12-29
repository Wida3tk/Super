export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { actorFor, loadAssessment } from "@/lib/competency/server";
import { signedForm } from "@/lib/competency/completion";

/** The QABA fieldwork form as a PDF. The candidate gets it only after the admin sends it. */
export async function GET(req: NextRequest) {
  const a = await loadAssessment(req.nextUrl.searchParams.get("id") || "");
  const actor = a && (await actorFor(a));
  if (!a || !actor || !(actor.role === "candidate" ? ["done"] : ["clinical", "send", "done"]).includes(a.stage))
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const pdf = await signedForm(a);
  return new NextResponse(new Uint8Array(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(`نموذج الساعات - ${a.name}.pdf`)}`, "Cache-Control": "private, no-store" },
  });
}
