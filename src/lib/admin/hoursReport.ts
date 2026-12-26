import { LIFECYCLE_STAGES, resolveLifecycleStage } from "@/lib/lifecycle/stages";
import { leaveActive, type TraineeLeave } from "@/lib/trainee/leave";
import { offersSupervision } from "./accountType";
import { ledgerEntries, supervisorLedger } from "./supervisorLedger";

type Named = { id: string; name?: string };
type Supervisor = Named & { isActive?: boolean; isDemo?: boolean; accountType?: string; availableSeats?: number; leave?: TraineeLeave | null };
type Trainee = Named & { isDemo?: boolean; status?: string; onboardingStage?: string; lifecycleStage?: string; lifecycleStageChangedAt?: string; currentSupervisorId?: string | null; leave?: TraineeLeave | null };
type Booking = { supervisorId?: string; studentName?: string; date?: string; time?: string; status?: string; bookingType?: string; meetingStatus?: string };

/** The six months ending at `month`, and the same six a year earlier. */
export function reportMonths(month: string) {
  const [year, mon] = month.split("-").map(Number);
  const at = (back: number) => new Date(Date.UTC(year, mon - 1 - back, 1)).toISOString().slice(0, 7);
  return [17, 16, 15, 14, 13, 12, 5, 4, 3, 2, 1, 0].map(at);
}

/** Where each supervisor stands today: open seats, trainees served or on leave, and initial interviews. */
function team(supervisors: Supervisor[], trainees: Trainee[], bookings: Booking[], today: string) {
  return supervisors.filter((s) => s.isActive !== false && !s.isDemo && offersSupervision(s)).map((s) => {
    const mine = trainees.filter((t) => !t.isDemo && t.currentSupervisorId === s.id);
    const stages = mine.map((t) => {
      const stage = resolveLifecycleStage(t);
      return stage === "active_service" && leaveActive(t.leave, today) ? "approved_pause" : stage;
    });
    const count = (stage: string) => stages.filter((x) => x === stage).length;
    return {
      name: s.name || null,
      seats: Math.max(0, Number(s.availableSeats) || 0),
      away: leaveActive(s.leave, today),
      active: count("active_service"), onLeave: count("approved_pause"), completed: count("completed"),
      interviews: bookings
        .filter((b) => b.supervisorId === s.id && b.status === "confirmed" && b.bookingType === "initial_interview" && b.date
          && (b.meetingStatus || "pending") === "pending")
        .map((b) => ({ name: b.studentName || null, date: b.date!, time: b.time || "" }))
        .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)),
    };
  });
}

/**
 * One month of supervision hours by supervisor and by trainee, counted the way
 * the supervisor's file counts them, and how many trainees stand at each stage
 * today. `sessions` and `rows` cover reportMonths(month). Names, hours, counts
 * and interview times only.
 */
export function hoursReport(input: {
  month: string;
  supervisors: Supervisor[];
  trainees: Trainee[];
  sessions: Parameters<typeof ledgerEntries>[0];
  rows: Parameters<typeof ledgerEntries>[1];
  bookings: Booking[];
  today: string;
}) {
  const ledger = supervisorLedger(input.sessions, input.rows);
  const entries = ledgerEntries(input.sessions, input.rows).filter((entry) => entry.month === input.month);
  const traineeNames = new Map(input.trainees.map((trainee) => [trainee.id, trainee.name]));
  const known = new Map(input.supervisors.map((supervisor) => [supervisor.id, supervisor]));
  const ids = [...ledger.keys()].filter((id) => ledger.get(id)!.has(input.month) && !known.get(id)?.isDemo);
  const round = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

  const supervisors = ids.map((id) => {
    const attended = new Map<string, { individual: number; group: number }>();
    for (const entry of entries) {
      if (entry.supervisorId !== id) continue;
      for (const traineeId of entry.traineeIds) {
        const hours = attended.get(traineeId) || { individual: 0, group: 0 };
        hours[entry.kind] += entry.duration;
        attended.set(traineeId, hours);
      }
    }
    return {
      name: known.get(id)?.name || null,
      ...ledger.get(id)!.get(input.month)!,
      trainees: [...attended].map(([traineeId, hours]) => ({
        name: traineeNames.get(traineeId) || null, individual: round(hours.individual), group: round(hours.group),
      })),
    };
  });
  const withoutHours = input.supervisors
    .filter((s) => s.isActive !== false && !s.isDemo && s.accountType !== "consultant" && !ids.includes(s.id))
    .map((s) => s.name || null);
  const stages = new Map<string, number>();
  let completedInMonth = 0;
  for (const trainee of input.trainees) {
    if (trainee.isDemo) continue;
    const stage = resolveLifecycleStage(trainee);
    stages.set(stage, (stages.get(stage) || 0) + 1);
    if (stage === "completed" && String(trainee.lifecycleStageChangedAt || "").startsWith(input.month)) completedInMonth++;
  }
  const trend = reportMonths(input.month).map((month) => {
    const hours = [...ledger].filter(([id]) => !known.get(id)?.isDemo).map(([, months]) => months.get(month));
    return {
      month,
      individual: round(hours.reduce((n, h) => n + (h?.individual || 0), 0)),
      group: round(hours.reduce((n, h) => n + (h?.group || 0), 0)),
    };
  });
  return {
    month: input.month, supervisors, withoutHours, completedInMonth, trend,
    team: team(input.supervisors, input.trainees, input.bookings, input.today),
    stages: LIFECYCLE_STAGES.map(({ key, short }) => ({ key, label: short, count: stages.get(key) || 0 })),
  };
}
