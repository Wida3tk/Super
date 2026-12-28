import "server-only";
import { adminDb } from "@/lib/firebase/admin";
import type { Assessment, Track } from "./model";
import { col, log } from "./server";

const clean = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** Opens a competency file for a paid candidate (admin or a permitted administrative assistant). Emails nobody: the first link does. */
export async function createCandidate(input: Record<string, unknown>, by: string): Promise<{ assessment: Assessment } | { error: string; status: number; id?: string }> {
  const name = clean(input.name, 120);
  const email = clean(input.email, 200).toLowerCase();
  const phone = clean(input.phone, 40);
  const track: Track = input.track === "renewal" ? "renewal" : "new";
  const paidAt = clean(input.paidAt, 10);
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !isDay(paidAt) || paidAt > new Date().toISOString().slice(0, 10))
    return { error: "INVALID_INPUT", status: 400 };
  const existing = await col().where("email", "==", email).get();
  const open = existing.docs.find((d) => !["done", "withdrawn", "failed"].includes(String(d.data().stage)));
  if (open) return { error: "ALREADY_OPEN", status: 409, id: open.id };
  const supervisorEmail = await adminDb.collection("supervisors").where("email", "==", email).limit(1).get();
  if (!supervisorEmail.empty) return { error: "EMAIL_IS_SUPERVISOR", status: 409 };
  const now = new Date().toISOString();
  const ref = col().doc();
  const assessment: Assessment = { id: ref.id, name, email, phone, track, stage: "new", paidAt, evaluatorId: null, skills: {}, documents: {}, interviews: [], round: 0, credited: null, createdAt: now };
  const { id: _omit, ...data } = assessment;
  void _omit;
  await ref.set({ ...data, createdBy: by, updatedAt: now });
  await log(ref.id, "created", by, { track, paidAt });
  return { assessment };
}
