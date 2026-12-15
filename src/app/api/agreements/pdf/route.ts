export const runtime = "nodejs";
export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { agreementHeld } from "@/lib/agreements/model";
import { agreementFileName, offerByToken, quoteFileName, renderAgreementPdf, renderQuotePdf } from "@/lib/agreements/server";

/** A signer's copy of the quote or the agreement, through their own link. */
export async function GET(req: NextRequest) {
  const found = await offerByToken(String(req.nextUrl.searchParams.get("t") || ""));
  if (!found || found.offer.status === "cancelled") return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const { offer, role } = found;
  const kind = req.nextUrl.searchParams.get("kind") === "agreement" ? "agreement" : "quote";
  if (kind === "agreement" && role === "trainee" && agreementHeld(offer.status)) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  if (kind === "quote" && role !== "trainee") return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  const pdf = kind === "quote" ? await renderQuotePdf(offer) : await renderAgreementPdf(offer);
  const name = kind === "quote" ? quoteFileName(offer) : agreementFileName(offer);
  return new NextResponse(Buffer.from(pdf), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, "Cache-Control": "no-store" },
  });
}
