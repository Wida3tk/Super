import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/serverAuth";
import { adminDb } from "@/lib/firebase/admin";
import { inviteTrainee } from "@/lib/auth/supervisorInvite";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Email trainees an activation link. Body: { traineeIds: string[] }, or
 * { pending: true } for every active trainee whose account was prepared by an
 * import and has not been invited or activated yet.
 */
export async function POST(request: NextRequest) {
  if (!(await requireAdmin())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  let docs: FirebaseFirestore.DocumentSnapshot[] = [];
  if (Array.isArray(body.traineeIds) && body.traineeIds.length && body.traineeIds.length <= 200) {
    docs = await adminDb.getAll(...body.traineeIds.map((id: unknown) => adminDb.collection("trainees").doc(String(id))));
  } else if (body.pending === true) {
    docs = (await adminDb.collection("trainees").where("accountStatus", "==", "prepared").get()).docs.filter((d) => d.data().status === "active");
  } else {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
  }
  const sent: unknown[] = [];
  const failed: { id: string; name?: string; error: string }[] = [];
  for (const doc of docs) {
    const data = doc.data();
    if (!doc.exists || !data) { failed.push({ id: doc.id, error: "NOT_FOUND" }); continue; }
    if (data.isDemo) { failed.push({ id: doc.id, name: data.name, error: "SKIPPED" }); continue; }
    try { sent.push(await inviteTrainee({ id: doc.id, ...data } as never)); }
    catch (error) { failed.push({ id: doc.id, name: data.name, error: error instanceof Error ? error.message : "FAILED" }); }
  }
  return NextResponse.json({ ok: true, sent, failed });
}
