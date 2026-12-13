export const runtime = "nodejs";
export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { requireFinance } from "@/lib/auth/serverAuth";
import type { Offer } from "@/lib/agreements/model";
import { agreementFileName, offersCol, quoteFileName, renderAgreementPdf, renderQuotePdf } from "@/lib/agreements/server";

/** Admin preview/download of a quote or agreement PDF at its current stage. */
export async function GET(req: NextRequest) {
  if (!(await requireFinance())) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const id = String(req.nextUrl.searchParams.get("id") || "").slice(0, 100);
  const kind = req.nextUrl.searchParams.get("kind") === "agreement" ? "agreement" : "quote";
  const snap = id ? await offersCol().doc(id).get() : null;
  if (!snap?.exists) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const offer = { id: snap.id, ...snap.data() } as Offer;
  const pdf = kind === "quote" ? await renderQuotePdf(offer) : await renderAgreementPdf(offer);
  const name = kind === "quote" ? quoteFileName(offer) : agreementFileName(offer);
  return new NextResponse(Buffer.from(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}`, "Cache-Control": "no-store" },
  });
}
