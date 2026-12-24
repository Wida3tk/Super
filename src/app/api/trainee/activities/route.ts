export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { getAuthenticatedTrainee, hasActiveTraineeService } from "@/lib/auth/serverAuth";
import type { FieldworkActivityType } from "@/types";
import { getTraineeActivityLedger } from "@/lib/supervision/activityLedger";
import { leaveActive, riyadhToday } from "@/lib/trainee/leave";
import { canChangeOwnEntry } from "@/lib/fieldwork/ownEntry";
import { isTime } from "@/lib/time/clock";

/** Hours cannot be added or sent while the trainee is on leave. */
const onLeave = (trainee: any) =>
  leaveActive(trainee?.leave, riyadhToday())
    ? NextResponse.json({ error: "ON_LEAVE", until: trainee.leave.until }, { status: 409 })
    : null;

const TYPES = new Set<FieldworkActivityType>([
  "direct",
  "indirect",
]);
const CATEGORIES = new Set([
  "service_delivery",
  "data_collection",
  "data_analysis",
  "assessment",
  "program_development",
  "reporting_graphing",
  "stakeholder_training",
  "fidelity_monitoring",
  "person_centered_meeting",
  "research_programming",
  "other_aba",
]);
const clean = (value: unknown, max = 2000) =>
  String(value || "")
    .trim()
    .slice(0, max);

function durationBetween(start: string, end: string) {
  if (!isTime(start) || !isTime(end)) return 0;
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  return Math.round(((eh * 60 + em - (sh * 60 + sm)) / 60) * 100) / 100;
}

function validActivityDate(value: unknown) {
  const date = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === date &&
    date <= new Date().toISOString().slice(0, 10);
}

export async function GET() {
  const trainee = await getAuthenticatedTrainee();
  if (!trainee) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasActiveTraineeService(trainee))
    return NextResponse.json({ error: "ASSIGNMENT_REQUIRED" }, { status: 403 });
  const activities = (await getTraineeActivityLedger(trainee.id))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return NextResponse.json({ activities });
}

export async function POST(req: NextRequest) {
  const trainee = await getAuthenticatedTrainee();
  if (!trainee || !hasActiveTraineeService(trainee))
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const leaveBlock = onLeave(trainee);
  if (leaveBlock) return leaveBlock;
  const body = await req.json();
  const {
    date,
    startTime,
    endTime,
    activityType,
    setting,
    format,
    observedWithClient,
    description,
    saveAsDraft,
    activityCategory,
    centerName,
    clientCode,
    planGoalId,
    evidenceNote,
  } = body;
  if (
    !validActivityDate(date) ||
    !startTime ||
    !endTime ||
    !TYPES.has(activityType) ||
    typeof description !== "string"
  ) {
    return NextResponse.json({ error: "INVALID_FIELDS" }, { status: 400 });
  }
  const duration = durationBetween(startTime, endTime);
  if (duration <= 0 || duration > 16)
    return NextResponse.json({ error: "INVALID_DURATION" }, { status: 400 });
  const isSupervision = activityType.startsWith("supervision_");
  if (!isSupervision && !CATEGORIES.has(activityCategory))
    return NextResponse.json(
      { error: "ACTIVITY_CATEGORY_REQUIRED" },
      { status: 400 },
    );
  if (
    isSupervision &&
    (!["in_person", "video"].includes(setting) ||
      !["individual", "group"].includes(format))
  ) {
    return NextResponse.json(
      { error: "SUPERVISION_DETAILS_REQUIRED" },
      { status: 400 },
    );
  }
  const approvalSnap = await adminDb
    .collection("monthlyApprovals")
    .doc(`${trainee.id}_${date.slice(0, 7)}`)
    .get();
  if (approvalSnap.exists && approvalSnap.data()?.locked)
    return NextResponse.json({ error: "MONTH_LOCKED" }, { status: 409 });
  const fieldworkStart = clean((trainee as any).fieldworkStartDate, 10);
  const courseworkStart = clean((trainee as any).courseworkStartDate, 10);
  if (!fieldworkStart || !courseworkStart)
    return NextResponse.json({ error: "ELIGIBILITY_DATES_REQUIRED" }, { status: 409 });
  if (
    (fieldworkStart && date < fieldworkStart) ||
    (courseworkStart && date < courseworkStart)
  )
    return NextResponse.json(
      { error: "BEFORE_ELIGIBLE_START" },
      { status: 400 },
    );
  const sameDay = await adminDb
    .collection("fieldworkActivities")
    .where("traineeId", "==", trainee.id)
    .where("date", "==", date)
    .limit(100)
    .get();
  const overlaps = sameDay.docs.some((d) => {
    const x = d.data();
    return (
      x.status !== "rejected" && startTime < x.endTime && endTime > x.startTime
    );
  });
  if (overlaps)
    return NextResponse.json({ error: "TIME_OVERLAP" }, { status: 409 });
  const now = new Date().toISOString();
  const ref = adminDb.collection("fieldworkActivities").doc();
  await ref.set({
    traineeId: trainee.id,
    supervisorId: trainee.currentSupervisorId,
    date,
    month: date.slice(0, 7),
    startTime,
    endTime,
    duration,
    activityType,
    setting: isSupervision ? setting : null,
    format: isSupervision ? format : null,
    observedWithClient: isSupervision ? Boolean(observedWithClient) : false,
    description: description.trim().slice(0, 2000),
    activityCategory: isSupervision ? null : activityCategory,
    centerName: clean(centerName, 200),
    clientCode: clean(clientCode, 80),
    planGoalId: clean(planGoalId, 100),
    evidenceNote: clean(evidenceNote, 1000),
    status: saveAsDraft ? "draft" : "submitted",
    createdAt: now,
    updatedAt: now,
  });
  return NextResponse.json({ success: true, id: ref.id });
}

export async function PATCH(req: NextRequest) {
  const trainee = await getAuthenticatedTrainee();
  if (!trainee)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasActiveTraineeService(trainee))
    return NextResponse.json({ error: "ASSIGNMENT_REQUIRED" }, { status: 403 });
  const leaveBlock = onLeave(trainee);
  if (leaveBlock) return leaveBlock;
  const body = await req.json();
  const { id, action } = body;
  if (typeof id !== "string" || !id || id.includes("/") || !["submit", "update"].includes(action))
    return NextResponse.json({ error: "INVALID_ACTION" }, { status: 400 });
  const now = new Date().toISOString();
  let changes: Record<string, unknown> = {};
  if (action === "update") {
    const date = clean(body.date, 10);
    const startTime = clean(body.startTime, 5);
    const endTime = clean(body.endTime, 5);
    const duration = durationBetween(startTime, endTime);
    if (duration <= 0 || duration > 16)
      return NextResponse.json({ error: "INVALID_DURATION" }, { status: 400 });
    if (!validActivityDate(date) || !TYPES.has(body.activityType))
      return NextResponse.json({ error: "INVALID_FIELDS" }, { status: 400 });
    if (!CATEGORIES.has(body.activityCategory))
      return NextResponse.json({ error: "ACTIVITY_CATEGORY_REQUIRED" }, { status: 400 });
    const fieldworkStart = clean((trainee as any).fieldworkStartDate, 10);
    const courseworkStart = clean((trainee as any).courseworkStartDate, 10);
    if (!fieldworkStart || !courseworkStart)
      return NextResponse.json({ error: "ELIGIBILITY_DATES_REQUIRED" }, { status: 409 });
    if (date < fieldworkStart || date < courseworkStart)
      return NextResponse.json({ error: "BEFORE_ELIGIBLE_START" }, { status: 400 });
    changes = {
      date,
      month: date.slice(0, 7),
      startTime,
      endTime,
      duration,
      activityType: body.activityType,
      activityCategory: body.activityCategory,
      setting: null,
      format: null,
      observedWithClient: false,
      centerName: clean(body.centerName, 200),
      clientCode: clean(body.clientCode, 80),
      planGoalId: clean(body.planGoalId, 100),
      evidenceNote: clean(body.evidenceNote, 1000),
      description: clean(body.description),
    };
  }
  const activities = adminDb.collection("fieldworkActivities");
  const approvals = adminDb.collection("monthlyApprovals");
  const ref = activities.doc(String(id));
  // Read and written together, so hours the supervisor decides on meanwhile are never overwritten.
  const result = await adminDb.runTransaction(async (tx) => {
    const current = (await tx.get(ref)).data();
    if (!current || current.traineeId !== trainee.id || !canChangeOwnEntry(current)) return { error: "FORBIDDEN", status: 403 };
    if (action === "submit" && current.status === "submitted") return null;
    for (const month of new Set([current.month, changes.month || current.month]))
      if ((await tx.get(approvals.doc(`${trainee.id}_${month}`))).data()?.locked) return { error: "MONTH_LOCKED", status: 409 };
    if (action === "update") {
      const sameDay = await tx.get(activities.where("traineeId", "==", trainee.id).where("date", "==", changes.date).limit(100));
      const overlaps = sameDay.docs.some((doc) => {
        const row = doc.data();
        return doc.id !== ref.id && row.status !== "rejected" &&
          String(changes.startTime) < row.endTime && String(changes.endTime) > row.startTime;
      });
      if (overlaps) return { error: "TIME_OVERLAP", status: 409 };
    }
    tx.update(ref, {
      ...changes,
      status: action === "update" && body.saveAsDraft && current.status === "draft" ? "draft" : "submitted",
      reviewerNote: null,
      updatedAt: now,
    });
    return null;
  });
  if (result) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ success: true });
}

/** Deletes hours the trainee recorded by mistake; a copy is kept for the administration. */
export async function DELETE(req: NextRequest) {
  const trainee = await getAuthenticatedTrainee();
  if (!trainee) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!hasActiveTraineeService(trainee))
    return NextResponse.json({ error: "ASSIGNMENT_REQUIRED" }, { status: 403 });
  const { id } = await req.json().catch(() => ({}));
  if (typeof id !== "string" || !id || id.includes("/")) return NextResponse.json({ error: "INVALID_ACTION" }, { status: 400 });
  const ref = adminDb.collection("fieldworkActivities").doc(id);
  const result = await adminDb.runTransaction(async (tx) => {
    const current = (await tx.get(ref)).data();
    if (!current || current.traineeId !== trainee.id || !canChangeOwnEntry(current)) return { error: "FORBIDDEN", status: 403 };
    if ((await tx.get(adminDb.collection("monthlyApprovals").doc(`${trainee.id}_${current.month}`))).data()?.locked)
      return { error: "MONTH_LOCKED", status: 409 };
    tx.set(adminDb.collection("deletedFieldworkActivities").doc(id), { ...current, deletedAt: new Date().toISOString(), deletedBy: trainee.id });
    tx.delete(ref);
    return null;
  });
  if (result) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ success: true });
}
