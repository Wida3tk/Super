// One calendar for a supervisor: initial interviews and consultations (bookings),
// their open interview slots (availability), supervision sessions (appointments)
// and open session slots. Dates and times are Riyadh wall-clock strings.

export type CalendarKind = "interview" | "consultation" | "interview_slot" | "session" | "session_slot" | "meeting";
export type CalendarState = "upcoming" | "open" | "completed" | "missed" | "cancelled";

export type CalendarEvent = {
  id: string; // the source document id
  kind: CalendarKind;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  duration: number; // hours
  title: string;
  state: CalendarState;
  meetLink?: string;
  notes?: string;
};

export const KIND_LABEL: Record<CalendarKind, string> = {
  interview: "مقابلة أولية",
  consultation: "استشارة",
  interview_slot: "موعد متاح للمقابلات",
  session: "جلسة إشراف",
  session_slot: "موعد متاح للجلسات",
  meeting: "اللقاء الشهري",
};

export const STATE_LABEL: Record<CalendarState, string> = {
  upcoming: "قادمة",
  open: "متاح",
  completed: "تمت",
  missed: "لم تتم",
  cancelled: "ملغاة",
};

export const MAX_CALENDAR_DAYS = 62;
const INTERVIEW_HOURS = 0.5;

type Doc = Record<string, unknown> & { id: string };
const str = (v: unknown) => (typeof v === "string" ? v : "");
const inRange = (d: string, from: string, to: string) => d >= from && d <= to;
const validDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const validTime = (v: unknown): v is string => typeof v === "string" && /^\d{2}:\d{2}$/.test(v);

function bookingState(b: Doc): CalendarState {
  if (b.status === "cancelled") return "cancelled";
  if (b.meetingStatus === "completed" || b.status === "completed" || b.status === "closed") return "completed";
  if (b.meetingStatus === "missed") return "missed";
  return "upcoming";
}

function appointmentState(a: Doc): CalendarState {
  if (a.status === "cancelled") return "cancelled";
  if (a.status === "completed") return "completed";
  if (a.status === "missed") return "missed";
  return "upcoming";
}

export function buildCalendarEvents(
  src: { bookings: Doc[]; availability: Doc[]; appointments: Doc[]; sessionSlots: Doc[]; meetings?: Doc[] },
  from: string,
  to: string,
): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  const ok = (d: Doc) => validDay(d.date) && validTime(d.time) && inRange(d.date as string, from, to);

  for (const b of src.bookings.filter(ok)) {
    const consultation = b.bookingType === "consultation";
    out.push({
      id: b.id, kind: consultation ? "consultation" : "interview", date: b.date as string, time: b.time as string,
      duration: INTERVIEW_HOURS, title: str(b.studentName) || "بدون اسم", state: bookingState(b), meetLink: str(b.meetLink) || undefined,
    });
  }
  // A booked interview slot is already shown by its booking.
  for (const s of src.availability.filter(ok).filter((s) => s.isBooked !== true)) {
    out.push({ id: s.id, kind: "interview_slot", date: s.date as string, time: s.time as string, duration: INTERVIEW_HOURS, title: "متاح", state: "open" });
  }
  for (const a of src.appointments.filter(ok)) {
    out.push({
      id: a.id, kind: "session", date: a.date as string, time: a.time as string, duration: Number(a.duration) || 1,
      title: str(a.traineeName) || "متدرب", state: appointmentState(a), meetLink: str(a.meetLink) || undefined, notes: str(a.notes) || undefined,
    });
  }
  for (const s of src.sessionSlots.filter(ok).filter((s) => s.status === "open")) {
    out.push({ id: s.id, kind: "session_slot", date: s.date as string, time: s.time as string, duration: Number(s.duration) || 1, title: "متاح", state: "open", meetLink: str(s.meetLink) || undefined });
  }
  for (const m of (src.meetings || []).filter(ok).filter((m) => m.status === "scheduled")) {
    out.push({ id: m.id, kind: "meeting", date: m.date as string, time: m.time as string, duration: 1, title: str(m.title) || "اللقاء الشهري", state: "upcoming", meetLink: str(m.meetLink) || undefined });
  }
  return out.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time) || a.kind.localeCompare(b.kind));
}

/** Validates the requested window; returns null when it is malformed or too long. */
export function calendarWindow(from: unknown, to: unknown): { from: string; to: string } | null {
  if (!validDay(from) || !validDay(to) || to < from) return null;
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000 + 1;
  if (!Number.isFinite(days) || days > MAX_CALENDAR_DAYS) return null;
  return { from, to };
}

// --- date helpers shared by the calendar UI (all on plain YYYY-MM-DD strings, no time zones) ---

export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
/** Weeks start on Sunday, as in Saudi Arabia. */
export const weekStart = (day: string) => addDays(day, -weekday(day));
export const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
export function monthGrid(day: string): string[] {
  const first = weekStart(monthStart(day));
  return Array.from({ length: 42 }, (_, i) => addDays(first, i));
}
export const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
export const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
