import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/serverAuth";
import { adminDb } from "@/lib/firebase/admin";
import { inviteSupervisor } from "@/lib/auth/supervisorInvite";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Email supervisors an activation link. Body: { supervisorIds: string[] } for
 * chosen supervisors, or { pending: true } for every supervisor whose account
 * was prepared (imported) and has not been invited or activated yet.
 */
export async function POST(request: NextRequest) {
  if (!(await requireAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  let docs: FirebaseFirestore.DocumentSnapshot[] = [];
  if (Array.isArray(body.supervisorIds) && body.supervisorIds.length && body.supervisorIds.length <= 100) {
    docs = await adminDb.getAll(...body.supervisorIds.map((id: unknown) => adminDb.collection("supervisors").doc(String(id))));
  } else if (body.pending === true) {
    docs = (await adminDb.collection("supervisors").where("accountStatus", "==", "prepared").get()).docs;
  } else {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
  }
  const sent: unknown[] = [];
  const failed: { id: string; name?: string; error: string }[] = [];
  for (const doc of docs) {
    const data = doc.data();
    if (!doc.exists || !data) { failed.push({ id: doc.id, error: "NOT_FOUND" }); continue; }
    if (data.isDemo || String(data.email || "").trim().toLowerCase() === adminEmail) { failed.push({ id: doc.id, name: data.name, error: "SKIPPED" }); continue; }
    if (data.accountType === "evaluator") { failed.push({ id: doc.id, name: data.name, error: "EVALUATOR_ACCOUNT" }); continue; }
    try { sent.push(await inviteSupervisor({ id: doc.id, ...data } as never)); }
    catch (error) { failed.push({ id: doc.id, name: data.name, error: error instanceof Error ? error.message : "FAILED" }); }
  }
  return NextResponse.json({ ok: true, sent, failed });
}
