export const runtime = "nodejs";
export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { validSignature } from "@/lib/agreements/model";
import { clientMeta } from "@/lib/agreements/server";
import { loadAssets } from "@/lib/agreements/pdf";
import { CLEARANCE_STATUS_LABEL, type Clearance } from "@/lib/clearance/model";
import { clearanceByToken, markViewed, signClearance } from "@/lib/clearance/server";
import { clearanceHtml } from "@/lib/clearance/template";

/** What the trainee sees from the emailed link. */
function view(c: Clearance) {
  const step = c.status === "signing" ? "sign" : c.status === "signed" ? "done" : "closed";
  return { step, name: c.trainee.name, docNo: c.docNo || "", program: c.data.program, statusLabel: CLEARANCE_STATUS_LABEL[c.status], html: step === "closed" ? "" : clearanceHtml(c, loadAssets(), { screen: true }) };
}

export async function GET(req: NextRequest) {
  const c = await clearanceByToken(String(req.nextUrl.searchParams.get("t") || ""));
  if (!c) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  await markViewed(c, clientMeta(req.headers)).catch((e) => console.error("[clearance] viewed", e));
  return NextResponse.json(view(c), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  if (body.agree !== true) return NextResponse.json({ error: "AGREE", message: "يجب الإقرار بالاطلاع على المخالصة والموافقة على ما ورد فيها." }, { status: 400 });
  if (!validSignature(body.signature)) return NextResponse.json({ error: "SIGNATURE", message: "ارسم توقيعك في المربع بشكل واضح." }, { status: 400 });
  const r = await signClearance(String(body.t || ""), body.signature, clientMeta(req.headers)).catch((e) => {
    console.error("[clearance] sign", e);
    return { error: "FAILED" as const };
  });
  if ("error" in r) {
    const code = r.error as "NOT_FOUND" | "WRONG_STEP" | "FAILED";
    const message = { NOT_FOUND: "الرابط غير صالح.", WRONG_STEP: "تم هذا الإجراء مسبقًا أو أن الرابط لم يعد صالحًا.", FAILED: "تعذّر حفظ المخالصة الآن بسبب خلل فني لدينا، ولم يُحفظ توقيعك. حاول لاحقًا." }[code];
    return NextResponse.json({ error: code, message }, { status: code === "FAILED" ? 500 : code === "NOT_FOUND" ? 404 : 409 });
  }
  return NextResponse.json({ success: true, ...view(r.clearance) });
}
