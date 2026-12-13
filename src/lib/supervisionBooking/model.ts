// Supervision appointments: a trainee books an open slot from their supervisor, or the supervisor
// schedules a session directly. Both are optional; logging the session itself stays as it is.

export type AppointmentStatus = "scheduled" | "cancelled" | "completed" | "missed";

export type Appointment = {
  id: string;
  supervisorId: string;
  supervisorName: string;
  traineeId: string;
  traineeName: string;
  date: string; // YYYY-MM-DD, Riyadh
  time: string; // HH:MM, Riyadh
  duration: number; // hours
  status: AppointmentStatus;
  createdBy: "trainee" | "supervisor";
  slotId: string | null;
  meetLink: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  cancelledBy?: "trainee" | "supervisor";
  cancelReason?: string;
  cancelledAt?: string;
};

export type Slot = {
  id: string;
  supervisorId: string;
  date: string;
  time: string;
  duration: number;
  status: "open" | "booked";
  appointmentId: string | null;
  meetLink: string;
  createdAt: string;
};

export const DURATIONS = [0.5, 1, 1.5, 2] as const;
export const MAX_DAYS_AHEAD = 120;
export const MAX_SLOTS_PER_REQUEST = 200;

export const STATUS_LABEL: Record<AppointmentStatus, string> = {
  scheduled: "مجدولة",
  cancelled: "ملغاة",
  completed: "تمت",
  missed: "لم تتم",
};

export const durationLabel = (h: number) =>
  h === 0.5 ? "نصف ساعة" : h === 1 ? "ساعة" : h === 1.5 ? "ساعة ونصف" : h === 2 ? "ساعتان" : `${h} ساعة`;

export const validDate = (d: unknown): d is string =>
  typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

export const validTime = (t: unknown): t is string => typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

export const validDuration = (h: unknown): h is number => DURATIONS.includes(Number(h) as (typeof DURATIONS)[number]);

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export const endTime = (time: string, duration: number) => hhmm(minutes(time) + Math.round(duration * 60));

/** True when two sessions on the same day share any minute. */
export function overlaps(a: { date: string; time: string; duration: number }, b: { date: string; time: string; duration: number }) {
  if (a.date !== b.date) return false;
  const [a0, b0] = [minutes(a.time), minutes(b.time)];
  return a0 < b0 + b.duration * 60 && b0 < a0 + a.duration * 60;
}

/** Back-to-back slots from `from` until `to`, each `duration` long; a session may not cross midnight. */
export function slotTimes(from: string, to: string, duration: number) {
  const out: string[] = [];
  const step = Math.round(duration * 60);
  for (let m = minutes(from); m + step <= Math.min(minutes(to), 24 * 60); m += step) out.push(hhmm(m));
  return out;
}

/** "Now" in Riyadh as a date and time, which is how every appointment is stored. */
export function riyadhNow(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export const startsAfterNow = (date: string, time: string, now = new Date()) => {
  const n = riyadhNow(now);
  return date > n.date || (date === n.date && time > n.time);
};

/** Hours between now and the start (negative once started). */
export function hoursUntil(date: string, time: string, now = new Date()) {
  const start = Date.parse(`${date}T${time}:00+03:00`);
  return (start - now.getTime()) / 3600000;
}

export function withinBookingWindow(date: string, now = new Date()) {
  const limit = new Date(now.getTime() + MAX_DAYS_AHEAD * 86400000);
  return date <= riyadhNow(limit).date;
}

export const validMeetLink = (v: unknown) => {
  const s = String(v ?? "").trim();
  if (!s) return true;
  try {
    return new URL(s).protocol === "https:" && s.length <= 500;
  } catch {
    return false;
  }
};

export const arabicDate = (d: string) =>
  new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

export const timeLabel = (t: string) => {
  const m = minutes(t);
  const h = Math.floor(m / 60) % 12 || 12;
  return `${h}:${String(m % 60).padStart(2, "0")} ${m < 720 ? "ص" : "م"}`;
};
