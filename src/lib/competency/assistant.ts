import "server-only";
import { adminDb } from "@/lib/firebase/admin";
import { isCompetencyEvaluator } from "@/lib/admin/accountType";
import { assistantCanAccessSupervisor, type AssistantAccess } from "@/lib/auth/assistantPolicy";
import { AssistantError, assistantAudit, liveAssistant } from "@/lib/auth/assistantOperations";
import { deadlineOf, isCandidateAssessment, STAGES, TRACK_LABEL, type Assessment } from "./model";
import { col, loadAssessment } from "./server";
import { linkEvaluator } from "./link";

const CLOSED = ["done", "withdrawn", "failed"];
const STAGE_LABEL: Record<string, string> = Object.fromEntries(STAGES.map((s) => [s.key, s.label]));

/**
 * An assistant sees open candidates waiting for an evaluator, and those linked to an evaluator in their scope.
 * Only what assignment needs: no scores, files, payments or interview notes.
 */
const visible = (user: AssistantAccess, a: Pick<Assessment, "evaluatorId" | "stage">) =>
  user.active === true && !CLOSED.includes(a.stage) && (!a.evaluatorId || assistantCanAccessSupervisor(user, a.evaluatorId));

async function evaluatorsFor(user: AssistantAccess) {
  const docs = user.scope === "all"
    ? (await adminDb.collection("supervisors").where("competencyEvaluator", "==", true).get()).docs
    : (await adminDb.getAll(...user.supervisorIds.map((id) => adminDb.collection("supervisors").doc(id)))).filter((d) => d.exists);
  return docs.filter((d) => d.data()?.isActive !== false && isCompetencyEvaluator(d.data())).map((d) => ({ id: d.id, name: String(d.data()?.name || "") }));
}

export async function assistantCompetencyBoard(user: AssistantAccess) {
  const [snap, evaluators] = await Promise.all([col().get(), evaluatorsFor(user)]);
  const names = new Map(evaluators.map((e) => [e.id, e.name]));
  const candidates = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }) as Assessment & Record<string, unknown>)
    .filter((a) => isCandidateAssessment(a) && visible(user, a))
    .map((a) => ({
      id: a.id, name: String(a.name || ""), email: String(a.email || ""), phone: String(a.phone || ""),
      track: TRACK_LABEL[a.track] || "", stage: a.stage, stageLabel: STAGE_LABEL[a.stage] || a.stage,
      evaluatorId: a.evaluatorId || "", evaluatorName: a.evaluatorId ? names.get(a.evaluatorId) || "" : "",
      deadline: a.paidAt ? deadlineOf(a) : "", createdAt: String(a.createdAt || ""),
    }))
    .sort((x, y) => Number(!!x.evaluatorId) - Number(!!y.evaluatorId) || y.createdAt.localeCompare(x.createdAt));
  return { candidates, evaluators };
}

/** Links or moves a candidate to an evaluator in the assistant's scope; the first link emails the candidate their start link. */
export async function assistantLinkCandidate(user: AssistantAccess, candidateId: string, evaluatorId: string) {
  const current = await adminDb.runTransaction((tx) => liveAssistant(tx, user));
  const a = await loadAssessment(candidateId);
  if (!a || !isCandidateAssessment(a as unknown as Record<string, unknown>)) throw new AssistantError("NOT_FOUND", 404);
  if (CLOSED.includes(a.stage)) throw new AssistantError("CLOSED", 409);
  if (!visible(current, a) || !assistantCanAccessSupervisor(current, evaluatorId)) throw new AssistantError("FORBIDDEN");
  if (a.evaluatorId === evaluatorId) throw new AssistantError("SAME_EVALUATOR", 409);
  const first = !a.evaluatorId;
  const linked = await linkEvaluator(a, evaluatorId, `assistant:${current.email}`);
  if ("error" in linked) throw new AssistantError(String(linked.error), linked.error === "DRIVE_FAILED" ? 502 : 400);
  await adminDb.runTransaction(async (tx) => assistantAudit(tx, current, "assistant_competency_linked", candidateId, { evaluatorId, previous: a.evaluatorId || null, competency: true }));
  return { first };
}
