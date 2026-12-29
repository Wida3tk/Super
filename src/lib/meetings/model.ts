/**
 * Monthly supervisor meetings: by default the first Wednesday of each month at 8 pm Riyadh,
 * with a Google Meet link, a reminder the day before and an attendance certificate (0.5 h)
 * for every supervisor marked present. Any meeting can be moved or cancelled.
 */
export const MEETINGS = "supervisorMeetings";
export const MEETING_CERTIFICATES = "meetingCertificates";
export const DEFAULT_TIME = "20:00";
export const MEETING_MINUTES = 60;
export const CERTIFICATE_HOURS = 0.5;
/** The approved design; a certificate issued on an earlier one is offered for sending again. */
export const CERTIFICATE_TEMPLATE = 2;
export type CertificateKind = "attendee" | "presenter";
/** What an issued certificate says, to tell whether it still matches the meeting and the name. */
export type IssuedCertificate = { status?: string; template?: number; kind?: string; name?: string; title?: string; date?: string; emailedAt?: string };

export type MeetingStatus = "scheduled" | "cancelled";
export type Meeting = {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD, Riyadh
  time: string; // HH:MM, Riyadh
  status: MeetingStatus;
  meetLink: string;
  googleEventId: string;
  attendees: string[]; // supervisor ids marked present
  reminderSentFor?: string; // the date the reminder was sent for; a move re-arms it
  attendanceSavedAt?: string;
  certificatesSentAt?: string;
  certificateTitle?: string; // English, as printed on the certificate
  presenterId?: string; // the attendee who presented; receives the presenter certificate
  createdAt: string;
  updatedAt: string;
};

export const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const DAYS_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

export const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
export const isTime = (v: unknown): v is string => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

export function riyadhToday(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(now);
}
export function addDays(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** First Wednesday of a month (month is 1-12). */
export function firstWednesday(year: number, month: number) {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const offset = (3 - first.getUTCDay() + 7) % 7;
  return new Date(Date.UTC(year, month - 1, 1 + offset)).toISOString().slice(0, 10);
}

/** Stable id per month, so the automatic schedule never duplicates a moved meeting. */
export const meetingIdFor = (year: number, month: number) => `m_${year}-${String(month).padStart(2, "0")}`;

/** The default meetings for this month and the next ones that are still ahead. */
export function plannedMeetings(today: string, months = 2) {
  const [y, m] = today.split("-").map(Number);
  const out: { id: string; date: string; title: string }[] = [];
  for (let i = 0; i < months; i++) {
    const year = y + Math.floor((m - 1 + i) / 12), month = ((m - 1 + i) % 12) + 1;
    const date = firstWednesday(year, month);
    if (date >= today) out.push({ id: meetingIdFor(year, month), date, title: defaultTitle(year, month) });
  }
  return out;
}

export const defaultTitle = (year: number, month: number) => `اللقاء الشهري للمشرفين | ${MONTHS_AR[month - 1]} ${year}`;

/** Riyadh is UTC+3 all year. */
export const meetingStart = (m: Pick<Meeting, "date" | "time">) => new Date(`${m.date}T${m.time}:00+03:00`);
export const meetingStarted = (m: Pick<Meeting, "date" | "time">, now = new Date()) => meetingStart(m).getTime() <= now.getTime();

export function arabicDate(day: string) {
  const d = new Date(`${day}T00:00:00Z`);
  return `${DAYS_AR[d.getUTCDay()]}، ${d.getUTCDate()} ${MONTHS_AR[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
export function arabicTime(time: string) {
  const [h, m] = time.split(":").map(Number);
  const period = h < 12 ? "صباحًا" : "مساءً";
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${period}`;
}

const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** 16 December 2026; the day keeps two digits as in the approved design. */
export const englishDate = (day: string) => `${day.slice(8, 10)} ${MONTHS_EN[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;

/** English text for the certificate, or null: its fonts have no Arabic letters. */
export function englishText(v: unknown, max: number) {
  const text = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  return text.length >= 2 && text.length <= max && /[A-Za-z]/.test(text) && /^[\x20-\x7E\u00C0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D]+$/.test(text) ? text : null;
}
export const NAME_MAX = 60;
export const TITLE_MAX = 150;

export const certificateKind = (m: Pick<Meeting, "presenterId">, supervisorId: string): CertificateKind => (m.presenterId === supervisorId ? "presenter" : "attendee");

/** Attendees still to be sent a certificate: none yet, an earlier design, changed details, or an email that failed. */
export function pendingCertificates(m: Pick<Meeting, "attendees" | "presenterId" | "certificateTitle" | "date">, names: Map<string, string>, issued: Record<string, IssuedCertificate>) {
  return m.attendees.filter((sid) => {
    if (!names.has(sid)) return false; // withdrawn since: nothing is sent
    const c = issued[sid];
    return !(c?.status === "issued" && c.template === CERTIFICATE_TEMPLATE && c.emailedAt && c.kind === certificateKind(m, sid)
      && c.name === names.get(sid) && c.title === m.certificateTitle && c.date === m.date);
  });
}

/** A readable number per certificate: SLK-MC-2026-12-007. */
export const certificateNumber = (date: string, seq: number) => `SLK-MC-${date.slice(0, 7)}-${String(seq).padStart(3, "0")}`;
export const certificateId = (meetingId: string, supervisorId: string) => `${meetingId}__${supervisorId}`;

/** Changes to a meeting from the admin form; null when invalid. */
export function parseMeetingPatch(body: Record<string, unknown>) {
  const title = typeof body.title === "string" ? body.title.trim().slice(0, 160) : "";
  if (!title || !isDay(body.date) || !isTime(body.time)) return null;
  return { title, date: body.date, time: body.time };
}
