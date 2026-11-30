export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { getAuthenticatedSupervisor } from "@/lib/auth/serverAuth";
import { riyadhNow } from "@/lib/competency/model";

/**
 * Interview slots an evaluator offers to their competency candidates
 * (collection competencySlots: supervisorId, at "YYYY-MM-DDTHH:mm" Riyadh time,
 * bookedBy assessment id or null). Candidates book them from their page.
 */
const clean = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
const isAt = (v: string) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}:00+03:00`));

export async function POST(req: NextRequest) {
  const supervisor = await getAuthenticatedSupervisor();
  if (!supervisor || supervisor.competencyEvaluator !== true) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const slots = adminDb.collection("competencySlots");
  const now = new Date().toISOString();

  if (body.action === "add") {
    const at = clean(body.at, 16);
    if (!isAt(at) || at <= riyadhNow()) return NextResponse.json({ error: "INVALID_TIME" }, { status: 400 });
    const mine = await slots.where("supervisorId", "==", supervisor.id).get();
    if (mine.docs.some((d) => d.data().at === at)) return NextResponse.json({ error: "DUPLICATE" }, { status: 409 });
    if (mine.docs.filter((d) => String(d.data().at) > riyadhNow()).length >= 60) return NextResponse.json({ error: "TOO_MANY" }, { status: 409 });
    const ref = await slots.add({ supervisorId: supervisor.id, at, bookedBy: null, createdAt: now });
    return NextResponse.json({ id: ref.id });
  }

  if (body.action === "remove") {
    const ref = slots.doc(clean(body.slotId, 100));
    const result = await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists || snap.data()?.supervisorId !== supervisor.id) return "NOT_FOUND";
      if (snap.data()?.bookedBy) return "BOOKED";
      tx.delete(ref);
      return "OK";
    });
    if (result !== "OK") return NextResponse.json({ error: result }, { status: result === "BOOKED" ? 409 : 404 });
    return NextResponse.json({ success: true });
  }

  if (body.action === "link") {
    const link = clean(body.link, 400);
    if (link && !/^https:\/\//.test(link)) return NextResponse.json({ error: "INVALID_LINK" }, { status: 400 });
    await adminDb.collection("supervisors").doc(supervisor.id).update({ competencyMeetLink: link || null, updatedAt: now });
    return NextResponse.json({ success: true });
  }

  return NextResponse.json({ error: "UNKNOWN_ACTION" }, { status: 400 });
}
