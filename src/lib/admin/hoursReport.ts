import { ledgerEntries, supervisorLedger } from "./supervisorLedger";

type Named = { id: string; name?: string };
type Supervisor = Named & { isActive?: boolean; isDemo?: boolean; accountType?: string };

/**
 * One month of supervision hours by supervisor and by trainee, counted the way
 * the supervisor's file counts them. Names and hours only.
 */
export function hoursReport(input: {
  month: string;
  supervisors: Supervisor[];
  trainees: Named[];
  sessions: (Parameters<typeof ledgerEntries>[0][number] & { deleted?: boolean })[];
  rows: Parameters<typeof ledgerEntries>[1];
}) {
  const sessions = input.sessions.filter((session) => !session.deleted);
  const ledger = supervisorLedger(sessions, input.rows);
  const entries = ledgerEntries(sessions, input.rows).filter((entry) => entry.month === input.month);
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
  return { month: input.month, supervisors, withoutHours };
}
