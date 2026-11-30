import type { Assessment } from "./model";

/** One credit per assessment, to the evaluator who held it, in the month it happened. */
export function creditFor(a: Pick<Assessment, "credited" | "evaluatorId">, reason: string, at: string) {
  if (a.credited || !a.evaluatorId) return null;
  return { evaluatorId: a.evaluatorId, month: at.slice(0, 7), reason };
}
