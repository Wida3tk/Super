export const runtime = "nodejs";
export const maxDuration = 60;

import { awayOn } from "@/lib/supervisor/leave";
import { NextRequest, NextResponse } from "next/server";
import { FieldPath } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase/admin";
import { hoursUntil, interviewsUsed, isExpired, MAX_INTERVIEWS, MAX_VIDEO_MB, RESCHEDULE_HOURS, readiness, requiredDocuments, skillList, skillReady, type Assessment, type Employment, type SkillState } from "@/lib/competency/model";
import { col, currentCandidateAssessment, log, notify, supervisorById } from "@/lib/competency/server";
import { syncInterviewEvent } from "@/lib/competency/calendar";
import { deleteFile, driveClient, ensureCandidateFolder, startUpload, verifyUpload } from "@/lib/competency/drive";

const clean = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);
const DOC_TYPES = new Set(["application/pdf", "image/png", "image/jpeg", "image/heic", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]);
const DOC_MAX = 25 * 1024 * 1024;

/** A slot is `doc:<key>`, `video:<skill>` or `sheet:<skill>`. */
function parseSlot(a: Assessment, slot: string) {
  const [kind, key] = slot.split(":");
  if (kind === "doc") {
    const def = requiredDocuments(a).find((d) => d.key === key);
    return def ? { kind, key } as const : null;
  }
  if (kind === "video" || kind === "sheet") {
    const def = skillList(a).find((d) => d.key === key);
    if (!def || (kind === "sheet" && !def.sheet)) return null;
    return { kind, key, def } as const;
  }
  return null;
}

/** Can the candidate change this slot now? */
function slotOpen(a: Assessment, slot: NonNullable<ReturnType<typeof parseSlot>>) {
  if (a.stage === "upload") return slot.kind === "doc" || a.skills?.[slot.key]?.status !== "ok";
  if (a.stage === "fix") return slot.kind !== "doc" && ["fix", "uploaded"].includes(String(a.skills?.[slot.key]?.status));
  return false;
}

export async function POST(req: NextRequest) {
  const a = await currentCandidateAssessment();
  if (!a) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const today = new Date().toISOString().slice(0, 10);
  if (isExpired(a, today)) return NextResponse.json({ error: "EXPIRED" }, { status: 409 });
  if (!a.evaluatorId) return NextResponse.json({ error: "NOT_LINKED" }, { status: 409 });
  const body = await req.json().catch(() => ({}));
  const now = new Date().toISOString();
  const ref = col().doc(a.id);

  if (body.action === "intake") {
    if (a.stage !== "upload") return NextResponse.json({ error: "LOCKED" }, { status: 409 });
    const employment = (["full_time", "part_time", "seeking"] as Employment[]).find((e) => e === body.employment);
    const intake = { agreed: body.agreed === true, nameAr: clean(body.nameAr, 120), nameEn: clean(body.nameEn, 120), phone: clean(body.phone, 40), employment };
    if (!intake.agreed || !intake.nameAr || !/^[A-Za-z][A-Za-z .'-]{2,}$/.test(intake.nameEn) || !intake.phone || !employment)
      return NextResponse.json({ error: "INVALID_INPUT" }, { status: 400 });
    await ref.update({ intake: { ...(a.intake || {}), ...intake }, updatedAt: now });
    return NextResponse.json({ success: true });
  }

  if (body.action === "initiate") {
    const slot = parseSlot(a, clean(body.slot, 60));
    if (!slot || !slotOpen(a, slot)) return NextResponse.json({ error: "SLOT_CLOSED" }, { status: 409 });
    const size = Number(body.size), mime = clean(body.mimeType, 120).toLowerCase(), fileName = clean(body.fileName, 150) || "file";
    if (!Number.isFinite(size) || size <= 0) return NextResponse.json({ error: "INVALID_FILE" }, { status: 400 });
    if (slot.kind === "video") {
      if (!mime.startsWith("video/")) return NextResponse.json({ error: "VIDEO_ONLY" }, { status: 400 });
      if (size > MAX_VIDEO_MB * 1024 * 1024) return NextResponse.json({ error: "VIDEO_TOO_LARGE" }, { status: 413 });
    } else {
      if (!DOC_TYPES.has(mime)) return NextResponse.json({ error: "DOC_TYPE" }, { status: 400 });
      if (size > DOC_MAX) return NextResponse.json({ error: "DOC_TOO_LARGE" }, { status: 413 });
    }
    try {
      const drive = driveClient();
      const folderId = (a as { driveFolderId?: string }).driveFolderId || await ensureCandidateFolder(drive, a.id, a.name);
      const uploadUrl = await startUpload({ folderId, assessmentId: a.id, slot: `${slot.kind}:${slot.key}`, fileName, mimeType: mime, size, origin: req.headers.get("origin") });
      return NextResponse.json({ uploadUrl });
    } catch (error) {
      console.error("competency upload init", error);
      return NextResponse.json({ error: "DRIVE_FAILED" }, { status: 502 });
    }
  }

  if (body.action === "complete") {
    const slotName = clean(body.slot, 60);
    const slot = parseSlot(a, slotName);
    if (!slot || !slotOpen(a, slot)) return NextResponse.json({ error: "SLOT_CLOSED" }, { status: 409 });
    const drive = driveClient();
    let file;
    try { file = await verifyUpload(drive, clean(body.fileId, 200), a.id, slotName); }
    catch { return NextResponse.json({ error: "FILE_NOT_VERIFIED" }, { status: 400 }); }
    // Drive names carry the slot as a prefix; the candidate sees their own file name.
    const entry = { fileId: file.id!, fileName: clean(String(file.name || "").replace(`${slotName} — `, ""), 200), uploadedAt: now };
    let previous: string | undefined;
    if (slot.kind === "doc") {
      previous = a.documents?.[slot.key]?.fileId;
      await ref.update(new FieldPath("documents", slot.key), entry, "updatedAt", now);
    } else {
      // Read-modify-write in a transaction: the video and its data sheet may finish at the same moment.
      previous = await adminDb.runTransaction(async (tx) => {
        const fresh = (await tx.get(ref)).data() as Assessment;
        const current: SkillState = fresh.skills?.[slot.key] || { status: "missing" };
        const next: SkillState = slot.kind === "video"
          ? { ...current, fileId: entry.fileId, fileName: entry.fileName, uploadedAt: now }
          : { ...current, sheetId: entry.fileId, sheetName: entry.fileName, uploadedAt: now };
        // In a fix round any new upload answers the note; otherwise the skill is ready once video and sheet are in.
        next.status = fresh.stage === "fix" ? "uploaded" : skillReady(slot.def, next) ? "uploaded" : "missing";
        tx.update(ref, new FieldPath("skills", slot.key), next, "updatedAt", now);
        return slot.kind === "video" ? current.fileId : current.sheetId;
      });
    }
    if (previous && previous !== entry.fileId) await deleteFile(drive, previous).catch(() => undefined);
    return NextResponse.json({ success: true, file: entry });
  }

  // Booking one of the evaluator's interview slots. Moving it is allowed up to 24 hours before.
  if (body.action === "book") {
    if (a.stage !== "interview") return NextResponse.json({ error: "WRONG_STAGE" }, { status: 409 });
    if (interviewsUsed(a) >= MAX_INTERVIEWS) return NextResponse.json({ error: "NO_ATTEMPTS" }, { status: 409 });
    const slotRef = adminDb.collection("competencySlots").doc(clean(body.slotId, 100));
    const evaluator = await supervisorById(a.evaluatorId);
    const result = await adminDb.runTransaction(async (tx) => {
      const [slotSnap, fresh] = await Promise.all([tx.get(slotRef), tx.get(ref)]);
      const slot = slotSnap.data();
      const current = (fresh.data() as Assessment).nextInterview;
      if (!slot || slot.supervisorId !== a.evaluatorId) return "NOT_FOUND";
      if (slot.bookedBy && slot.bookedBy !== a.id) return "TAKEN";
      if (awayOn(evaluator?.leave, String(slot.at).slice(0, 10))) return "TAKEN";
      if (hoursUntil(String(slot.at)) < 2) return "TOO_SOON";
      if (current?.at && hoursUntil(current.at) < RESCHEDULE_HOURS) return "TOO_LATE_TO_MOVE";
      const previous = current?.slotId && current.slotId !== slotRef.id ? adminDb.collection("competencySlots").doc(current.slotId) : null;
      if (previous) tx.update(previous, { bookedBy: null, updatedAt: now });
      tx.update(slotRef, { bookedBy: a.id, bookedAt: now });
      tx.update(ref, { nextInterview: { at: slot.at, link: evaluator?.competencyMeetLink || current?.link || null, slotId: slotRef.id, calendarEventId: current?.calendarEventId || null }, updatedAt: now });
      return current?.at ? `MOVED:${slot.at}` : `BOOKED:${slot.at}`;
    });
    if (!result.includes(":")) return NextResponse.json({ error: result }, { status: 409 });
    const [kind, at] = [result.split(":")[0], result.slice(result.indexOf(":") + 1)];
    // The evaluator's Google Calendar: a new invitation, or the same event moved.
    const event = await syncInterviewEvent({ assessmentId: a.id, candidateName: a.name, candidateEmail: a.email, evaluatorName: String(evaluator?.name || ""), evaluatorEmail: evaluator?.email, at, existingEventId: a.nextInterview?.calendarEventId });
    if (event) await ref.update({ "nextInterview.calendarEventId": event.eventId, ...(!evaluator?.competencyMeetLink && event.meetLink ? { "nextInterview.link": event.meetLink } : {}) });
    await log(a.id, kind === "MOVED" ? "interview_moved" : "interview_booked", a.email, { at });
    const link = evaluator?.competencyMeetLink || event?.meetLink || a.nextInterview?.link || "";
    await notify({
      to: a.email, subject: kind === "MOVED" ? "تغيير موعد مقابلة تقييم الكفاءة" : "تأكيد موعد مقابلة تقييم الكفاءة", greeting: `مرحبًا ${a.name}`,
      lines: [`موعد المقابلة: ${at.slice(0, 10)} الساعة ${at.slice(11)} بتوقيت السعودية، ومدتها 30 دقيقة.`, `المحاولة ${interviewsUsed(a) + 1} من ${MAX_INTERVIEWS}. يمكن تغيير الموعد من صفحة الخدمة قبل 24 ساعة على الأقل.`, ...(link ? [`رابط الاجتماع: ${link}`] : [])],
      action: { label: "فتح صفحة الخدمة", path: "/ar/competency" },
    });
    if (evaluator) await notify({
      to: evaluator.email, subject: `${kind === "MOVED" ? "تغيير موعد" : "حجز"} مقابلة تقييم الكفاءة: ${a.name}`, greeting: `مرحباً ${evaluator.name}`,
      lines: [`${kind === "MOVED" ? "غيّر" : "حجز"} ${a.name} موعد المقابلة: ${at.replace("T", " الساعة ")} (بتوقيت السعودية).`],
      action: { label: "فتح تقييمات الكفاءة", path: `/ar/supervisor-dashboard?section=competency&assessment=${a.id}` },
    });
    return NextResponse.json({ success: true, at });
  }

  if (body.action === "submit") {
    if (!["upload", "fix"].includes(a.stage)) return NextResponse.json({ error: "LOCKED" }, { status: 409 });
    const ready = readiness(a);
    if (!ready.canSubmit) return NextResponse.json({ error: "NOT_READY", ...ready }, { status: 409 });
    const update: Record<string, unknown> = { stage: "review", round: (a.round || 0) + 1, submittedAt: now, reviewDueFrom: today, updatedAt: now };
    for (const d of skillList(a)) {
      if (a.skills?.[d.key]?.status === "uploaded") update[`skills.${d.key}.status`] = "submitted";
    }
    if (!a.intake?.submittedAt) update["intake.submittedAt"] = now;
    await ref.update(update);
    await log(a.id, "submitted", a.email, { round: (a.round || 0) + 1 });
    const evaluator = await supervisorById(a.evaluatorId);
    if (evaluator) await notify({
      to: evaluator.email, subject: `متطلبات تقييم الكفاءة جاهزة للمراجعة: ${a.name}`, greeting: `مرحباً ${evaluator.name}`,
      lines: [`أرسل ${a.name} ${a.stage === "fix" ? "التعديلات المطلوبة" : "متطلبات تقييم الكفاءة"} للمراجعة. المراجعة خلال 5 أيام عمل.`],
      action: { label: "فتح المراجعة", path: `/ar/supervisor-dashboard?section=competency&assessment=${a.id}` },
    });
    return NextResponse.json({ success: true });
  }

  return NextResponse.json({ error: "UNKNOWN_ACTION" }, { status: 400 });
}
