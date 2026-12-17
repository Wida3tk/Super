export const runtime = "nodejs";
export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { requireFinance } from "@/lib/auth/serverAuth";
import { clearancesCol, decideClearance, resendClearance, syncStageClearances } from "@/lib/clearance/server";
import type { Clearance } from "@/lib/clearance/model";

/** Financial clearances for the accountant and the admin, with each trainee's plan for context. */
export async function GET() {
  if (!(await requireFinance())) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  await syncStageClearances().catch((e) => console.error("[clearance] sync", e));
  const snap = await clearancesCol().get();
  const rows = snap.docs.map((d) => {
    const { signature: _s, tokenHash: _t, ...rest } = { id: d.id, ...d.data() } as Clearance;
    void _s; void _t;
    return rest;
  });
  const plans: Record<string, { total: number; paid: number }> = {};
  const refs = rows.map((r) => adminDb.collection("financialPlans").doc(r.traineeId));
  if (refs.length) for (const p of await adminDb.getAll(...refs)) if (p.exists) plans[p.id] = { total: Number(p.data()?.totalAmount || 0), paid: Number(p.data()?.paidAmount || 0) };
  rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return NextResponse.json({ clearances: rows, plans }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const finance = await requireFinance();
  if (!finance) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const id = String(body.id || "");
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
  const actor = { email: String(finance.user.email || ""), name: finance.name };
  if (body.action === "decide") {
    const r = await decideClearance(id, body.outcome, body.data || {}, actor);
    if ("error" in r) return NextResponse.json({ error: "INVALID", message: r.error }, { status: 409 });
    const s = r.clearance.status;
    const message = s === "signing" ? `أُصدرت المخالصة ${r.clearance.docNo} وأُرسلت للمتدرب لتوقيعها.` : s === "due" ? "سُجّل «يوجد مبلغ مستحق». بعد السداد اختر «تم السداد» لإصدار المخالصة للتوقيع." : "سُجّل «لا يحتاج مخالصة».";
    return NextResponse.json({ success: true, message: r.emailFailed ? `${message} لكن تعذّر إرسال الإيميل؛ اضغط «إعادة إرسال الرابط».` : message });
  }
  if (body.action === "resend") {
    const r = await resendClearance(id);
    if ("error" in r) return NextResponse.json({ error: "INVALID", message: r.error }, { status: 409 });
    if (r.emailFailed) return NextResponse.json({ error: "EMAIL", message: "تعذّر إرسال الإيميل. حاول مرة أخرى." }, { status: 502 });
    return NextResponse.json({ success: true, message: `أُعيد إرسال رابط التوقيع إلى ${r.clearance.trainee.email}.` });
  }
  return NextResponse.json({ error: "ACTION_NOT_ALLOWED" }, { status: 400 });
}
