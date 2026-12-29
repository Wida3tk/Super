export const runtime = "nodejs";
export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/serverAuth";
import { englishText, NAME_MAX, parseMeetingPatch, riyadhToday, TITLE_MAX } from "@/lib/meetings/model";
import {
  attachMeetLink, cancelMeeting, createMeeting, ensureSchedule, invitedSupervisors, issuedCertificates, listMeetings, meetingsCol, saveAttendance, saveCertificateDetails, sendCertificates,
  sendMeetingReminder, updateMeeting,
} from "@/lib/meetings/server";

const validId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200 && !v.includes("/");
const ERRORS: Record<string, [number, string]> = {
  NOT_FOUND: [404, "اللقاء غير موجود."],
  CANCELLED: [409, "اللقاء ملغى."],
  NOT_STARTED: [409, "يُسجَّل الحضور بعد بدء اللقاء."],
  HAS_ATTENDANCE: [409, "سُجّل حضور لهذا اللقاء؛ لا يمكن إلغاؤه."],
  NO_ATTENDANCE: [409, "سجّل الحضور أولًا."],
  MISSING_DETAILS: [409, "أكمل عنوان الشهادة وأسماء الحاضرين بالإنجليزي أولًا."],
  PRESENTER_ABSENT: [409, "اختر المقدّم من الحاضرين."],
};
const fail = (code: string) => NextResponse.json({ error: code, message: ERRORS[code]?.[1] || "تعذّر تنفيذ الإجراء." }, { status: ERRORS[code]?.[0] || 400 });

/** Meetings (adding the default ones when missing), invited supervisors and certificate counts. */
export async function GET() {
  if (!(await requireAdmin())) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  await ensureSchedule().catch((error) => console.error("[meetings] schedule:", error));
  const [meetings, supervisors, certificates] = await Promise.all([listMeetings(), invitedSupervisors(), issuedCertificates()]);
  return NextResponse.json({ meetings, supervisors: supervisors.map(({ id, name, certificateName }) => ({ id, name, certificateName })), certificates, today: riyadhToday(), now: new Date().toISOString() },
    { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const actor = admin.email || "admin";
  const body = await req.json().catch(() => ({}));
  if (body.action === "create") {
    const input = parseMeetingPatch(body);
    if (!input) return NextResponse.json({ error: "INVALID_DATA", message: "أكمل العنوان والتاريخ والوقت." }, { status: 400 });
    if (input.date < riyadhToday()) return NextResponse.json({ error: "PAST", message: "التاريخ في الماضي." }, { status: 400 });
    const id = await createMeeting(input, actor);
    const created = (await meetingsCol().doc(id).get()).data();
    return NextResponse.json({ success: true, id, message: created?.meetLink ? "أُضيف اللقاء وأُنشئ رابط Meet ووصلت الدعوات للتقويم." : "أُضيف اللقاء، لكن تعذّر إنشاء رابط Meet؛ أعد المحاولة." });
  }
  if (!validId(body.id)) return NextResponse.json({ error: "INVALID_DATA" }, { status: 400 });
  if (body.action === "update") {
    const input = parseMeetingPatch(body);
    if (!input) return NextResponse.json({ error: "INVALID_DATA", message: "أكمل العنوان والتاريخ والوقت." }, { status: 400 });
    const result = await updateMeeting(body.id, input);
    return result === "OK" ? NextResponse.json({ success: true, message: "حُفظ التعديل، وتحدّث موعد التقويم." }) : fail(result);
  }
  if (body.action === "cancel") {
    const result = await cancelMeeting(body.id);
    return result === "OK" ? NextResponse.json({ success: true, message: "أُلغي اللقاء." }) : fail(result);
  }
  const snap = await meetingsCol().doc(body.id).get();
  if (!snap.exists) return fail("NOT_FOUND");
  const meeting = { id: snap.id, attendees: [], meetLink: "", googleEventId: "", ...snap.data() } as never as Parameters<typeof sendMeetingReminder>[0];
  if (meeting.status === "cancelled") return fail("CANCELLED");
  if (body.action === "retry_link") {
    if (meeting.meetLink) return NextResponse.json({ success: true, message: "الرابط موجود." });
    return (await attachMeetLink(meeting)) ? NextResponse.json({ success: true, message: "أُنشئ رابط Meet." }) : NextResponse.json({ error: "CALENDAR", message: "تعذّر إنشاء الرابط." }, { status: 502 });
  }
  if (body.action === "remind") {
    const sent = await sendMeetingReminder(meeting);
    return NextResponse.json({ success: true, message: `وصل التذكير إلى ${sent} مشرفًا.` });
  }
  if (body.action === "attendance") {
    if (!Array.isArray(body.supervisorIds) || !body.supervisorIds.every(validId) || body.supervisorIds.length > 300) return NextResponse.json({ error: "INVALID_DATA" }, { status: 400 });
    const result = await saveAttendance(body.id, body.supervisorIds, actor);
    if ("error" in result) return fail(String(result.error));
    return NextResponse.json({ success: true, message: `حُفظ الحضور (${result.attendees}).` });
  }
  if (body.action === "certificate_details") {
    const title = englishText(body.title, TITLE_MAX);
    const names: Record<string, string> = {};
    for (const [sid, value] of Object.entries(body.names && typeof body.names === "object" ? body.names : {})) {
      const name = englishText(value, NAME_MAX);
      if (!validId(sid) || !name) return NextResponse.json({ error: "INVALID_DATA", message: "اكتب أسماء الحاضرين بالإنجليزي." }, { status: 400 });
      names[sid] = name;
    }
    if (!title) return NextResponse.json({ error: "INVALID_DATA", message: "اكتب عنوان الشهادة بالإنجليزي." }, { status: 400 });
    const result = await saveCertificateDetails(body.id, { title, presenterId: validId(body.presenterId) ? body.presenterId : "", names }, actor);
    return result === "OK" ? NextResponse.json({ success: true, message: "حُفظت بيانات الشهادات. عاينها ثم أرسلها." }) : fail(result);
  }
  if (body.action === "certificates") {
    const result = await sendCertificates(body.id, actor);
    if ("error" in result) return fail(String(result.error));
    if (!result.issued) return NextResponse.json({ success: true, message: "كل الحاضرين لديهم شهادات من قبل." });
    return NextResponse.json({ success: true, message: `صدرت ${result.issued} شهادة وأُرسلت ${result.emailed} بالبريد.`, warning: result.emailed < result.issued ? "تعذّر إرسال بعض الشهادات بالبريد. اضغط الإرسال مرة ثانية لمن لم تصله." : "" });
  }
  return NextResponse.json({ error: "ACTION_NOT_ALLOWED" }, { status: 400 });
}
