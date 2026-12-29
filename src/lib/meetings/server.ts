import "server-only";
import { adminDb } from "@/lib/firebase/admin";
import { offersSupervision } from "@/lib/admin/accountType";
import { cancelCalendarEvent, createCalendarEvent, updateCalendarEvent } from "@/lib/calendar/googleCalendar";
import { sendAgreementEmail } from "@/lib/email/emailService";
import { recordOperationalFailure } from "@/lib/operations/monitoring";
import { certificateFileName, certificatePdf, type CertificateData } from "./certificate";
import {
  addDays, arabicDate, arabicTime, certificateId, certificateNumber, CERTIFICATE_HOURS, CERTIFICATE_TEMPLATE, certificateKind, pendingCertificates, MEETING_CERTIFICATES, MEETING_MINUTES, MEETINGS,
  meetingStart, meetingStarted, plannedMeetings, riyadhToday, DEFAULT_TIME, type IssuedCertificate, type Meeting,
} from "./model";

export const meetingsCol = () => adminDb.collection(MEETINGS);
export const certificatesCol = () => adminDb.collection(MEETING_CERTIFICATES);
const appUrl = () => process.env.NEXT_PUBLIC_APP_URL || "https://spv.sulukera.com";
const asMeeting = (d: FirebaseFirestore.DocumentSnapshot) => ({ id: d.id, attendees: [], meetLink: "", googleEventId: "", ...d.data() }) as unknown as Meeting;

/** Supervisors invited to every meeting: active supervision accounts only (withdrawn supervisors are excluded). */
export async function invitedSupervisors() {
  const snap = await adminDb.collection("supervisors").select("name", "email", "isActive", "isDemo", "accountType", "certificateName").get();
  return snap.docs
    .filter((d) => d.data().isActive !== false && !d.data().isDemo && offersSupervision(d.data()) && String(d.data().email || "").includes("@"))
    .map((d) => ({ id: d.id, name: String(d.data().name || ""), email: String(d.data().email).trim().toLowerCase(), certificateName: String(d.data().certificateName || "") }))
    .sort((a, b) => a.name.localeCompare(b.name, "ar"));
}
const adminEmail = () => process.env.ADMIN_EMAIL?.trim().toLowerCase() || "";

/** Creates the Google Calendar event with its Meet link; a failure leaves the meeting without a link to retry. */
export async function attachMeetLink(meeting: Meeting) {
  try {
    const people = await invitedSupervisors();
    const start = meetingStart(meeting);
    const event = await createCalendarEvent({
      summary: meeting.title,
      description: "اللقاء الشهري لمشرفي سلوكيرا. تُصدر شهادة حضور لكل مشرف يُسجَّل حضوره.",
      startDateTime: `${meeting.date}T${meeting.time}:00+03:00`,
      endDateTime: new Date(start.getTime() + MEETING_MINUTES * 60000).toISOString(),
      attendeeEmails: [...new Set([...people.map((p) => p.email), adminEmail()].filter(Boolean))],
      timeZone: "Asia/Riyadh",
    });
    await meetingsCol().doc(meeting.id).update({ meetLink: event.meetLink, googleEventId: event.googleEventId, calendarError: null, updatedAt: new Date().toISOString() });
    return true;
  } catch (error) {
    console.error("[meetings] calendar:", error);
    await meetingsCol().doc(meeting.id).update({ calendarError: "تعذّر إنشاء رابط Meet", updatedAt: new Date().toISOString() });
    await recordOperationalFailure({ service: "google_calendar", operation: "create_meeting_event", entityType: "meeting", entityId: meeting.id, error, retryPayload: { meetingId: meeting.id } }).catch(() => undefined);
    return false;
  }
}

/** Adds this month's and next month's default meeting when missing. Never touches an existing (moved or cancelled) one. */
export async function ensureSchedule(today = riyadhToday()) {
  for (const plan of plannedMeetings(today)) {
    const ref = meetingsCol().doc(plan.id);
    const now = new Date().toISOString();
    const created = await adminDb.runTransaction(async (tx) => {
      if ((await tx.get(ref)).exists) return false;
      tx.create(ref, { title: plan.title, date: plan.date, time: DEFAULT_TIME, status: "scheduled", meetLink: "", googleEventId: "", attendees: [], auto: true, createdAt: now, updatedAt: now });
      return true;
    });
    if (created) await attachMeetLink(asMeeting(await ref.get()));
  }
}

export async function listMeetings() {
  const snap = await meetingsCol().orderBy("date", "desc").limit(60).get();
  return snap.docs.map(asMeeting);
}

export async function createMeeting(input: { title: string; date: string; time: string }, actor: string) {
  const now = new Date().toISOString();
  const ref = meetingsCol().doc();
  await ref.set({ ...input, status: "scheduled", meetLink: "", googleEventId: "", attendees: [], auto: false, createdBy: actor, createdAt: now, updatedAt: now });
  await attachMeetLink(asMeeting(await ref.get()));
  return ref.id;
}

/** Moving a meeting moves its calendar event and re-arms the day-before reminder. */
export async function updateMeeting(id: string, input: { title: string; date: string; time: string }) {
  const ref = meetingsCol().doc(id);
  const current = await ref.get();
  if (!current.exists) return "NOT_FOUND";
  const m = asMeeting(current);
  if (m.status === "cancelled") return "CANCELLED";
  const moved = m.date !== input.date || m.time !== input.time;
  await ref.update({ ...input, ...(moved ? { reminderSentFor: null } : {}), updatedAt: new Date().toISOString() });
  if (moved && m.googleEventId) {
    const start = meetingStart(input);
    await updateCalendarEvent(m.googleEventId, `${input.date}T${input.time}:00+03:00`, new Date(start.getTime() + MEETING_MINUTES * 60000).toISOString()).catch((error) => console.error("[meetings] move event:", error));
  }
  return "OK";
}

export async function cancelMeeting(id: string) {
  const ref = meetingsCol().doc(id);
  const current = await ref.get();
  if (!current.exists) return "NOT_FOUND";
  const m = asMeeting(current);
  if (m.attendees.length) return "HAS_ATTENDANCE";
  await ref.update({ status: "cancelled", updatedAt: new Date().toISOString() });
  if (m.googleEventId) await cancelCalendarEvent(m.googleEventId).catch((error) => console.error("[meetings] cancel event:", error));
  return "OK";
}

/** Reminder email and portal notification to every invited supervisor, and the admin. */
export async function sendMeetingReminder(meeting: Meeting) {
  const people = await invitedSupervisors();
  const when = `${arabicDate(meeting.date)} الساعة ${arabicTime(meeting.time)}`;
  const now = new Date().toISOString();
  let sent = 0;
  for (const person of people) {
    try {
      await sendAgreementEmail({
        to: person.email, subject: `تذكير: ${meeting.title}`, title: `أهلًا ${person.name}`,
        paragraphs: [`نذكّرك بـ«${meeting.title}» ${when} بتوقيت الرياض.`, "تصدر شهادة حضور بنصف ساعة تدريبية لكل من يُسجَّل حضوره، وتجدها في صفحة «اللقاءات الشهرية»."],
        button: meeting.meetLink ? { label: "دخول اللقاء", url: meeting.meetLink } : { label: "اللقاءات الشهرية", url: `${appUrl()}/ar/supervisor-dashboard?section=meetings` },
      });
      sent++;
    } catch (error) { console.error("[meetings] reminder:", person.email, error); }
  }
  const batch = adminDb.batch();
  for (const person of people) batch.set(adminDb.collection("notifications").doc(), {
    targetType: "supervisor", supervisorId: person.id, type: "meeting_reminder", read: false, createdAt: now,
    message: `تذكير: ${meeting.title} ${when}`,
  });
  batch.update(meetingsCol().doc(meeting.id), { reminderSentFor: meeting.date, reminderSentAt: now, reminderCount: sent });
  await batch.commit();
  if (adminEmail()) await sendAgreementEmail({
    to: adminEmail(), subject: `تذكير: ${meeting.title}`, title: "تذكير اللقاء الشهري",
    paragraphs: [`«${meeting.title}» ${when}.`, `وصل التذكير إلى ${sent} مشرفًا. سجّل الحضور من صفحة «اللقاءات الشهرية»، ثم أرسل الشهادات بعد نهاية اللقاء.`],
    button: meeting.meetLink ? { label: "دخول اللقاء", url: meeting.meetLink } : { label: "اللقاءات الشهرية", url: `${appUrl()}/ar/admin/meetings` },
  }).catch((error) => console.error("[meetings] admin reminder:", error));
  return sent;
}

/** Daily: the meetings of tomorrow (Riyadh) that were not reminded for this date yet. */
export async function runMeetingReminders(today = riyadhToday()) {
  await ensureSchedule(today).catch((error) => console.error("[meetings] schedule:", error));
  const snap = await meetingsCol().where("date", "==", addDays(today, 1)).get();
  let sent = 0;
  for (const meeting of snap.docs.map(asMeeting)) {
    if (meeting.status !== "scheduled" || meeting.reminderSentFor === meeting.date) continue;
    await sendMeetingReminder(meeting);
    sent++;
  }
  return sent;
}

/**
 * Saves who attended; it can be saved again during the meeting as people join. Sends nothing.
 * Removing someone revokes a certificate already sent to them.
 */
export async function saveAttendance(id: string, supervisorIds: string[], actor: string) {
  const ref = meetingsCol().doc(id);
  const current = await ref.get();
  if (!current.exists) return { error: "NOT_FOUND" as const };
  const meeting = asMeeting(current);
  if (meeting.status !== "scheduled") return { error: "CANCELLED" as const };
  if (!meetingStarted(meeting)) return { error: "NOT_STARTED" as const };
  const people = new Map((await invitedSupervisors()).map((p) => [p.id, p]));
  // Keep past attendees even if withdrawn since; new marks must be invited supervisors.
  const attendees = [...new Set(supervisorIds)].filter((sid) => people.has(sid) || meeting.attendees.includes(sid));
  const now = new Date().toISOString();
  const existing = await certificatesCol().where("meetingId", "==", id).get();
  const batch = adminDb.batch();
  for (const d of existing.docs) if (d.data().status === "issued" && !attendees.includes(String(d.data().supervisorId)))
    batch.update(d.ref, { status: "revoked", revokedAt: now, revokedBy: actor });
  batch.update(ref, { attendees, attendanceSavedAt: now, attendanceSavedBy: actor, updatedAt: now });
  await batch.commit();
  return { attendees: attendees.length };
}

/** The English details printed on the certificates: the title, who presented, and the names, which are kept for later meetings. */
export async function saveCertificateDetails(id: string, input: { title: string; presenterId: string; names: Record<string, string> }, actor: string) {
  const ref = meetingsCol().doc(id);
  const current = await ref.get();
  if (!current.exists) return "NOT_FOUND";
  const meeting = asMeeting(current);
  if (meeting.status !== "scheduled") return "CANCELLED";
  if (!meeting.attendees.length) return "NO_ATTENDANCE";
  if (input.presenterId && !meeting.attendees.includes(input.presenterId)) return "PRESENTER_ABSENT";
  const people = new Map((await invitedSupervisors()).map((p) => [p.id, p]));
  const now = new Date().toISOString();
  const batch = adminDb.batch();
  for (const [sid, name] of Object.entries(input.names)) if (people.has(sid) && meeting.attendees.includes(sid) && people.get(sid)!.certificateName !== name)
    batch.update(adminDb.collection("supervisors").doc(sid), { certificateName: name, certificateNameUpdatedBy: actor, certificateNameUpdatedAt: now });
  batch.update(ref, { certificateTitle: input.title, presenterId: input.presenterId, updatedAt: now });
  await batch.commit();
  return "OK";
}

/** The certificates of a meeting (or all of them), by meeting and supervisor. */
export async function issuedCertificates(meetingId?: string) {
  const snap = await (meetingId ? certificatesCol().where("meetingId", "==", meetingId) : certificatesCol()).get();
  const out: Record<string, Record<string, IssuedCertificate & { number?: string }>> = {};
  for (const d of snap.docs) (out[String(d.data().meetingId)] ||= {})[String(d.data().supervisorId)] = d.data();
  return out;
}

/** The certificate as it would be sent, for the admin to check first. */
export async function previewCertificate(id: string, supervisorId: string): Promise<CertificateData | null> {
  const current = await meetingsCol().doc(id).get();
  if (!current.exists) return null;
  const meeting = asMeeting(current);
  const name = (await invitedSupervisors()).find((p) => p.id === supervisorId)?.certificateName;
  if (!name || !meeting.certificateTitle || !meeting.attendees.includes(supervisorId)) return null;
  return { number: "", name, title: meeting.certificateTitle, date: meeting.date, kind: certificateKind(meeting, supervisorId) };
}

/** Issues and emails the certificates still due (see pendingCertificates); the admin runs it after the meeting. */
export async function sendCertificates(id: string, actor: string) {
  const ref = meetingsCol().doc(id);
  const current = await ref.get();
  if (!current.exists) return { error: "NOT_FOUND" as const };
  const meeting = asMeeting(current);
  if (meeting.status !== "scheduled") return { error: "CANCELLED" as const };
  if (!meeting.attendees.length) return { error: "NO_ATTENDANCE" as const };
  const people = new Map((await invitedSupervisors()).map((p) => [p.id, p]));
  const existing = (await issuedCertificates(id))[id] || {};
  const due = pendingCertificates(meeting, new Map([...people].map(([sid, p]) => [sid, p.certificateName])), existing);
  if (!due.length) return { issued: 0, emailed: 0 };
  const title = meeting.certificateTitle;
  if (!title || due.some((sid) => !people.get(sid)!.certificateName)) return { error: "MISSING_DETAILS" as const };
  const now = new Date().toISOString();
  let seq = Object.keys(existing).length;
  const issue: { id: string; email: string; person: string; again: boolean; data: CertificateData }[] = [];
  const batch = adminDb.batch();
  for (const sid of due) {
    const cid = certificateId(id, sid), prior = existing[sid], person = people.get(sid)!;
    const data: CertificateData = { number: String(prior?.number || certificateNumber(meeting.date, ++seq)), name: person.certificateName, title, date: meeting.date, kind: certificateKind(meeting, sid) };
    batch.set(certificatesCol().doc(cid), {
      meetingId: id, supervisorId: sid, supervisorName: person.name, meetingTitle: meeting.title, name: data.name, title, date: data.date, kind: data.kind,
      template: CERTIFICATE_TEMPLATE, hours: CERTIFICATE_HOURS, number: data.number, status: "issued", issuedAt: now, issuedBy: actor,
    });
    batch.set(adminDb.collection("notifications").doc(), {
      targetType: "supervisor", supervisorId: sid, type: "meeting_certificate", read: false, createdAt: now,
      message: `صدرت ${data.kind === "presenter" ? "شهادة تقديمك" : "شهادة حضورك"}: ${meeting.title}`,
    });
    issue.push({ id: cid, email: person.email, person: person.name, again: !!prior?.emailedAt && prior.status === "issued", data });
  }
  batch.update(ref, { certificatesSentAt: now, certificatesSentBy: actor, updatedAt: now });
  await batch.commit();

  let emailed = 0;
  for (const item of issue) {
    const presenter = item.data.kind === "presenter";
    try {
      const pdf = await certificatePdf(item.data);
      await sendAgreementEmail({
        to: item.email, subject: `${presenter ? "شهادة تقديم" : "شهادة حضور"}: ${meeting.title}`, title: `أهلًا ${item.person}`,
        paragraphs: [
          `${presenter ? "شكرًا لتقديمك" : "شكرًا لحضورك"} «${meeting.title}» بتاريخ ${arabicDate(item.data.date)}.`,
          item.again ? "نرفق لك شهادتك بالقالب المعتمد، وتحل محل النسخة التي وصلتك سابقًا. وتجدها أيضًا في صفحة «اللقاءات الشهرية»." : "نرفق لك الشهادة، وتجدها أيضًا في صفحة «اللقاءات الشهرية».",
        ],
        attachments: [{ filename: certificateFileName(item.data), content: Buffer.from(pdf).toString("base64") }],
      });
      await certificatesCol().doc(item.id).update({ emailedAt: new Date().toISOString() });
      emailed++;
    } catch (error) {
      console.error("[meetings] certificate email:", error);
      await recordOperationalFailure({ service: "email", operation: "send_meeting_certificate", entityType: "meetingCertificate", entityId: item.id, error, retryPayload: { certificateId: item.id } }).catch(() => undefined);
    }
  }
  return { issued: issue.length, emailed };
}
