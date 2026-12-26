import { LIFECYCLE_STAGES, resolveLifecycleStage } from "@/lib/lifecycle/stages";
import { ledgerEntries, supervisorLedger } from "./supervisorLedger";

type Named = { id: string; name?: string };
type Supervisor = Named & { isActive?: boolean; isDemo?: boolean; accountType?: string };
type Trainee = Named & { isDemo?: boolean; status?: string; onboardingStage?: string; lifecycleStage?: string; lifecycleStageChangedAt?: string };

/**
 * One month of supervision hours by supervisor and by trainee, counted the way
 * the supervisor's file counts them, and how many trainees stand at each stage
 * today. Names, hours and counts only.
 */
export function hoursReport(input: {
  month: string;
  supervisors: Supervisor[];
  trainees: Trainee[];
  sessions: Parameters<typeof ledgerEntries>[0];
  rows: Parameters<typeof ledgerEntries>[1];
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
  return {
    month: input.month, supervisors, withoutHours, completedInMonth,
    stages: LIFECYCLE_STAGES.map(({ key, short }) => ({ key, label: short, count: stages.get(key) || 0 })),
  };
}
